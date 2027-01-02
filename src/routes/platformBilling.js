import { Router } from 'express';
import { z } from 'zod';
import {
  query as defaultQuery,
  transaction as defaultTransaction,
} from '../db.js';
import { httpError } from '../middleware/errors.js';
import { platformAdminOnly } from '../middleware/auth.js';
import { resolvePaidSubscriptionPeriod, resolveSubscriptionLifecycle } from '../utils/subscriptionLifecycle.js';

export function createPlatformBillingRouter(dependencies = {}) {
  const { query = defaultQuery, transaction = defaultTransaction } = dependencies;
  const router = Router();
  router.use(platformAdminOnly);

  router.get('/', async (_req, res) => {
    const { rows } = await query(
      `select s.id as "schoolId", s.name as "schoolName", s.school_code as "schoolCode",
              ss.id as "subscriptionId", ss.status as "storedStatus",
              ss.trial_started_at as "trialStartedAt", ss.trial_ends_at as "trialEndsAt",
              ss.starts_at as "startsAt", ss.ends_at as "endsAt",
              ss.grace_ends_at as "graceEndsAt", ss.admin_suspended_at as "adminSuspendedAt",
              ss.admin_suspend_reason as "suspendReason", ss.amount_due_kobo as "amountDueKobo",
              s.trial_extended_at as "trialExtendedAt",
              ss.pending_tier_id as "pendingTierId",
              t.code as "tierCode", t.name as "tierName",
              pt.code as "pendingTierCode", pt.name as "pendingTierName"
         from schools s
         left join lateral (
           select * from school_subscriptions ss0 where ss0.school_id = s.id
           order by ss0.created_at desc limit 1
         ) ss on true
         left join tiers t on t.id = ss.tier_id
         left join tiers pt on pt.id = ss.pending_tier_id
        order by s.name`
    );
    const schools = rows.map((row) => ({
      ...row,
      lifecycle: resolveSubscriptionLifecycle({
        status: row.storedStatus,
        trialEndsAt: row.trialEndsAt,
        endsAt: row.endsAt,
        graceEndsAt: row.graceEndsAt,
        adminSuspendedAt: row.adminSuspendedAt,
        tierCode: row.tierCode,
      }),
    }));
    const waiting = await query(
      `select p.id as "paymentId", p.school_id as "schoolId",
              s.name as "schoolName", s.school_code as "schoolCode",
              p.amount_kobo as "amountKobo", p.payment_reference as "paymentReference",
              p.created_at as "submittedAt", q.invoice_number as "invoiceNumber",
              q.academic_year as "academicYear", q.term, q.period_end_date as "periodEndDate",
              t.name as "tierName", t.availability_status as "tierAvailabilityStatus",
              t.is_available as "tierIsAvailable", p.student_count as "studentCount"
         from payments p
         join schools s on s.id = p.school_id
         join billing_quotes q on q.id = p.quote_id and q.school_id = p.school_id
         join tiers t on t.id = p.tier_id
        where p.status = 'pending_review'
        order by p.created_at asc`
    );
    res.json({ schools, waitingPayments: waiting.rows });
  });

  router.post('/payments/:paymentId/confirm', async (req, res) => {
    const { paymentId } = z.object({ paymentId: z.string().uuid() }).parse(req.params);
    const input = z.object({ note: z.string().trim().max(500).default('') }).parse(req.body || {});
    const result = await transaction(async (client) => {
      const payment = (await client.query(
        `select p.id, p.school_id, p.quote_id, p.tier_id, p.student_count, p.amount_kobo,
                p.payment_reference, p.status, q.academic_year, q.term, q.term_start_date,
                q.period_end_date, q.invoice_number, s.name as school_name, s.school_code,
                t.code as tier_code, t.name as tier_name,
                t.availability_status as tier_availability_status, t.is_available,
                q.price_per_student_kobo, q.minimum_invoice_kobo
           from payments p
           join billing_quotes q on q.id = p.quote_id and q.school_id = p.school_id
           join schools s on s.id = p.school_id
           join tiers t on t.id = p.tier_id
          where p.id = $1
          for update of p, q`,
        [paymentId]
      )).rows[0];
      if (!payment) throw httpError(404, 'Payment submission not found.');
      if (payment.status !== 'pending_review') throw httpError(409, 'This payment is no longer waiting for confirmation.');
      if (payment.tier_availability_status !== 'live' || !payment.is_available) {
        throw httpError(409, 'This subscription tier is not currently available and cannot be activated.');
      }
      if (!payment.period_end_date) throw httpError(409, 'The invoice has no school closing date; payment cannot be activated safely.');
      const currentPeriod = (await client.query(
        `select coalesce(ends_at, trial_ends_at) as "currentPeriodEnd"
           from school_subscriptions
          where school_id = $1 and status in ('trial', 'active', 'grace')
          order by created_at desc limit 1`,
        [payment.school_id]
      )).rows[0];
      let period;
      try {
        period = resolvePaidSubscriptionPeriod({
          termStartDate: payment.term_start_date,
          periodEndDate: payment.period_end_date,
          currentPeriodEnd: currentPeriod?.currentPeriodEnd || null,
        });
      } catch {
        throw httpError(409, 'The invoice term dates are invalid; payment cannot be activated safely.');
      }
      const receiptSeq = (await client.query("select nextval('subscription_receipt_number_seq')::bigint as value")).rows[0].value;
      const receiptYear = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos', year: 'numeric' }).format(new Date());
      const receiptNumber = 'NXT-RCP-' + receiptYear + '-' + String(receiptSeq).padStart(6, '0');

      await client.query(
        `update school_subscriptions set status = 'ended', updated_at = now()
          where school_id = $1 and status in ('trial', 'active', 'grace')`,
        [payment.school_id]
      );
      const subscription = (await client.query(
        `insert into school_subscriptions
           (school_id, tier_id, status, student_count_at_billing,
            price_per_student_kobo_snapshot, minimum_invoice_kobo_snapshot,
            amount_due_kobo, academic_year, term, term_start_date,
            starts_at, ends_at, grace_ends_at, created_by)
         select $1, t.id, 'active', $2, $3, $4, $5, $6, $7, $8,
                now(), $9, $10, $11
           from tiers t where t.id = $12
         returning id`,
        [payment.school_id, payment.student_count, payment.price_per_student_kobo,
          payment.minimum_invoice_kobo, payment.amount_kobo, payment.academic_year,
          payment.term, payment.term_start_date, period.endsAt, period.graceEndsAt,
          req.user.id, payment.tier_id]
      )).rows[0];
      if (!subscription) throw httpError(409, 'The selected subscription tier is unavailable.');
      await client.query(
        `update payments set status = 'approved', reviewed_by = $1, reviewed_at = now(),
                review_note = $2, receipt_number = $3, receipt_issued_at = now(),
                subscription_id = $4, updated_at = now()
          where id = $5`,
        [req.user.id, input.note, receiptNumber, subscription.id, paymentId]
      );
      await client.query(
        `update billing_quotes set status = 'paid' where id = $1 and school_id = $2`,
        [payment.quote_id, payment.school_id]
      );
      await client.query(
        `insert into school_notifications
           (school_id, target_user_id, kind, title, body, dedupe_key)
         select $1, sm.user_id, 'subscription_payment',
                'Payment confirmed', $2, 'payment-confirmed-' || $3
           from school_memberships sm
          where sm.school_id = $1 and sm.role = 'school_admin' and sm.status = 'active'
         on conflict (school_id, target_user_id, dedupe_key) do nothing`,
        [payment.school_id,
          'Your ' + payment.tier_name + ' subscription payment was confirmed. Your plan is active until ' + payment.period_end_date + '. Receipt ' + receiptNumber + '.',
          paymentId]
      );
      await client.query(
        `insert into platform_audit_logs (actor_user_id, action, entity_type, entity_id, details)
         values ($1, 'subscription.payment_confirmed', 'payment', $2, $3::jsonb)`,
        [req.user.id, paymentId, JSON.stringify({
          schoolId: payment.school_id, invoiceNumber: payment.invoice_number,
          receiptNumber, amountKobo: payment.amount_kobo, tierCode: payment.tier_code,
          periodEndDate: payment.period_end_date, note: input.note,
        })]
      );
      return { paymentId, schoolId: payment.school_id, receiptNumber, subscriptionId: subscription.id };
    });
    res.json(result);
  });

  router.post('/schools/:schoolId/trial-extension', async (req, res) => {
    const { schoolId } = z.object({ schoolId: z.string().uuid() }).parse(req.params);
    const input = z.object({
      days: z.number().int().min(1).max(14),
      reason: z.string().trim().min(3).max(300),
    }).parse(req.body || {});
    const result = await transaction(async (client) => {
      const school = (await client.query('select id, trial_extended_at from schools where id = $1 for update', [schoolId])).rows[0];
      if (!school) throw httpError(404, 'School not found.');
      if (school.trial_extended_at) throw httpError(409, 'The one-time trial extension has already been used for this school.');
      const subscription = (await client.query(
        `select id, status, trial_ends_at from school_subscriptions
          where school_id = $1 order by created_at desc limit 1 for update`,
        [schoolId]
      )).rows[0];
      if (!subscription || subscription.status !== 'trial') throw httpError(409, 'Only a school with a trial subscription can receive a trial extension.');
      const updated = (await client.query(
        `update school_subscriptions
            set trial_ends_at = greatest(coalesce(trial_ends_at, now()), now()) + ($1::text || ' days')::interval,
                updated_at = now()
          where id = $2 returning trial_ends_at as "trialEndsAt"`,
        [input.days, subscription.id]
      )).rows[0];
      await client.query('update schools set trial_extended_at = now(), trial_extended_by = $1 where id = $2', [req.user.id, schoolId]);
      await client.query(
        `insert into platform_audit_logs (actor_user_id, action, entity_type, entity_id, details)
         values ($1, 'subscription.trial_extended', 'school_subscription', $2, $3::jsonb)`,
        [req.user.id, subscription.id, JSON.stringify({ schoolId, days: input.days, reason: input.reason, trialEndsAt: updated.trialEndsAt })]
      );
      return { schoolId, trialEndsAt: updated.trialEndsAt };
    });
    res.json(result);
  });

  router.patch('/schools/:schoolId/plan', async (req, res) => {
    const { schoolId } = z.object({ schoolId: z.string().uuid() }).parse(req.params);
    const input = z.object({
      tierId: z.string().uuid(),
      reason: z.string().trim().min(3).max(300),
    }).parse(req.body || {});
    const result = await transaction(async (client) => {
      const tier = (await client.query(
        "select id, code from tiers where id = $1 and availability_status <> 'coming_soon'", [input.tierId]
      )).rows[0];
      if (!tier) throw httpError(404, 'Available subscription tier not found.');
      const current = (await client.query(
        'select id, pending_tier_id from school_subscriptions where school_id = $1 order by created_at desc limit 1 for update',
        [schoolId]
      )).rows[0];
      if (!current) throw httpError(404, 'School subscription not found.');
      await client.query('update school_subscriptions set pending_tier_id = $1, updated_at = now() where id = $2', [tier.id, current.id]);
      await client.query(
        `insert into platform_audit_logs (actor_user_id, action, entity_type, entity_id, details)
         values ($1, 'subscription.plan_change_scheduled', 'school_subscription', $2, $3::jsonb)`,
        [req.user.id, current.id, JSON.stringify({ schoolId, previousPendingTierId: current.pending_tier_id, pendingTierId: tier.id, reason: input.reason })]
      );
      return { schoolId, pendingTierId: tier.id, pendingTierCode: tier.code, appliesAt: 'next confirmed renewal' };
    });
    res.json(result);
  });

  router.post('/schools/:schoolId/suspend', async (req, res) => {
    const { schoolId } = z.object({ schoolId: z.string().uuid() }).parse(req.params);
    const input = z.object({ reason: z.string().trim().min(3).max(300) }).parse(req.body || {});
    const result = await transaction(async (client) => {
      const current = (await client.query(
        'select id, admin_suspended_at from school_subscriptions where school_id = $1 order by created_at desc limit 1 for update',
        [schoolId]
      )).rows[0];
      if (!current) throw httpError(404, 'School subscription not found.');
      if (current.admin_suspended_at) throw httpError(409, 'This school subscription is already suspended.');
      await client.query(
        'update school_subscriptions set admin_suspended_at = now(), admin_suspended_by = $1, admin_suspend_reason = $2, updated_at = now() where id = $3',
        [req.user.id, input.reason, current.id]
      );
      await client.query(
        `insert into platform_audit_logs (actor_user_id, action, entity_type, entity_id, details)
         values ($1, 'subscription.suspended', 'school_subscription', $2, $3::jsonb)`,
        [req.user.id, current.id, JSON.stringify({ schoolId, reason: input.reason })]
      );
      return { schoolId, status: 'suspended' };
    });
    res.json(result);
  });

  router.post('/schools/:schoolId/reactivate', async (req, res) => {
    const { schoolId } = z.object({ schoolId: z.string().uuid() }).parse(req.params);
    const input = z.object({ reason: z.string().trim().min(3).max(300) }).parse(req.body || {});
    const result = await transaction(async (client) => {
      const current = (await client.query(
        'select id, admin_suspended_at from school_subscriptions where school_id = $1 order by created_at desc limit 1 for update',
        [schoolId]
      )).rows[0];
      if (!current) throw httpError(404, 'School subscription not found.');
      if (!current.admin_suspended_at) throw httpError(409, 'This school subscription is not suspended.');
      await client.query(
        "update school_subscriptions set admin_suspended_at = null, admin_suspended_by = null, admin_suspend_reason = '', updated_at = now() where id = $1",
        [current.id]
      );
      await client.query(
        `insert into platform_audit_logs (actor_user_id, action, entity_type, entity_id, details)
         values ($1, 'subscription.reactivated', 'school_subscription', $2, $3::jsonb)`,
        [req.user.id, current.id, JSON.stringify({ schoolId, reason: input.reason })]
      );
      return { schoolId, status: 'reactivated' };
    });
    res.json(result);
  });

  return router;
}
