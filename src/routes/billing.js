import { Router } from 'express';
import { z } from 'zod';
import { query as defaultQuery, queryOne as defaultQueryOne, currentTenantId as defaultCurrentTenantId } from '../db.js';
import { adminOnly } from '../middleware/auth.js';
import { httpError } from '../middleware/errors.js';
import { calculateTierQuote } from '../utils/tierBilling.js';

export function createBillingRouter(dependencies = {}) {
  const {
    query = defaultQuery,
    queryOne = defaultQueryOne,
    currentTenantId = defaultCurrentTenantId,
  } = dependencies;
  const router = Router();

  router.use(adminOnly);

  function schoolId() {
    const id = currentTenantId();
    if (!id) throw httpError(401, 'School context is required.');
    return id;
  }

  router.get('/subscription', async (_req, res) => {
    const tenantId = schoolId();
    const subscription = await queryOne(
      `select ss.id, ss.status, t.id as "tierId", t.code as "tierCode",
              t.name as "tierName",
              ss.student_count_at_billing as "studentCountAtBilling",
              ss.price_per_student_kobo_snapshot as "pricePerStudentKobo",
              ss.minimum_invoice_kobo_snapshot as "minimumInvoiceKobo",
              ss.amount_due_kobo as "amountDueKobo", ss.currency,
              ss.academic_year as "academicYear", ss.term,
              ss.term_start_date as "termStartDate",
              ss.trial_started_at as "trialStartedAt", ss.trial_ends_at as "trialEndsAt",
              ss.starts_at as "startsAt", ss.ends_at as "endsAt",
              ss.grace_ends_at as "graceEndsAt", ss.created_at as "createdAt"
         from school_subscriptions ss
         join tiers t on t.id = ss.tier_id
        where ss.school_id = $1
        order by ss.created_at desc
        limit 1`,
      [tenantId]
    );
    res.json({ subscription });
  });

  router.get('/history', async (_req, res) => {
    const tenantId = schoolId();
    const { rows } = await query(
      `select ss.id, ss.status, t.code as "tierCode", t.name as "tierName",
              ss.student_count_at_billing as "studentCountAtBilling",
              ss.price_per_student_kobo_snapshot as "pricePerStudentKobo",
              ss.minimum_invoice_kobo_snapshot as "minimumInvoiceKobo",
              ss.amount_due_kobo as "amountDueKobo", ss.currency,
              ss.academic_year as "academicYear", ss.term,
              ss.term_start_date as "termStartDate",
              ss.trial_started_at as "trialStartedAt", ss.trial_ends_at as "trialEndsAt",
              ss.starts_at as "startsAt", ss.ends_at as "endsAt",
              ss.grace_ends_at as "graceEndsAt", ss.created_at as "createdAt"
         from school_subscriptions ss
         join tiers t on t.id = ss.tier_id
        where ss.school_id = $1
        order by ss.created_at desc
        limit 50`,
      [tenantId]
    );
    res.json({ data: rows });
  });

  router.get('/tiers', async (_req, res) => {
    const { rows } = await query(
      `select id, code, name,
              price_per_student_kobo as "pricePerStudentKobo",
              minimum_invoice_kobo as "minimumInvoiceKobo",
              currency, availability_status as "availabilityStatus",
              (availability_status <> 'coming_soon') as "isAvailable", sort_order as "sortOrder"
         from tiers
        order by sort_order`
    );
    res.json({ data: rows });
  });

  router.post('/quote', async (req, res) => {
    const input = z.object({ tierId: z.string().uuid() }).strict().parse(req.body || {});
    const tenantId = schoolId();
    const tier = await queryOne(
      `select id, code, name, price_per_student_kobo as "pricePerStudentKobo",
              minimum_invoice_kobo as "minimumInvoiceKobo",
              availability_status as "availabilityStatus",
              (availability_status <> 'coming_soon') as "isAvailable"
         from tiers
        where id = $1`,
      [input.tierId]
    );
    if (!tier) throw httpError(404, 'Subscription tier not found.');
    if (tier.availabilityStatus === 'coming_soon' || !tier.isAvailable) {
      throw httpError(409, 'This subscription tier is not available yet.');
    }

    const settings = await queryOne(
      'select academic_year as "academicYear", current_term as term from settings where school_id = $1',
      [tenantId]
    );
    if (!settings?.academicYear || !settings?.term) {
      throw httpError(409, 'School academic year and current term must be configured before requesting a quote.');
    }

    const period = await queryOne(
      `select term_begins::text as "termStartDate"
         from report_periods
        where school_id = $1 and academic_year = $2 and term = $3`,
      [tenantId, settings.academicYear, settings.term]
    );
    if (!period?.termStartDate) {
      throw httpError(409, 'Set the current term start date in Report Settings before requesting a subscription quote.');
    }

    const baseline = await queryOne(
      'select baseline_date::text as "baselineDate" from student_enrollment_baselines where school_id = $1',
      [tenantId]
    );
    if (!baseline?.baselineDate) {
      throw httpError(409, 'Enrollment history is not initialized for this school. Contact Nextech support before requesting a quote.');
    }

    let enrollmentSource = 'event_history';
    let enrollmentSnapshotId = null;
    let studentCount = 0;
    if (period.termStartDate <= baseline.baselineDate) {
      const approvedSnapshot = await queryOne(
        `select id, student_count as "studentCount"
           from enrollment_billing_snapshots
          where school_id = $1 and academic_year = $2 and term = $3
            and term_start_date = $4::date`,
        [tenantId, settings.academicYear, settings.term, period.termStartDate]
      );
      if (!approvedSnapshot) {
        throw httpError(409, 'This term began before reliable enrollment history was available. A Platform Admin must approve an enrollment snapshot before billing can be quoted.');
      }
      enrollmentSource = 'approved_snapshot';
      enrollmentSnapshotId = approvedSnapshot.id;
      studentCount = Number(approvedSnapshot.studentCount);
    } else {
      const enrollment = await queryOne(
        `select count(*)::int as "studentCount"
           from (
             select distinct on (student_id)
                    student_id, status, admission_date, is_deleted
               from student_enrollment_events
              where school_id = $1
                and recorded_at < ($2::date::timestamp at time zone 'Africa/Lagos')
              order by student_id, recorded_at desc, id desc
           ) latest
          where status = 'Active'
            and is_deleted = false
            and (admission_date is null or admission_date <= $2::date)`,
        [tenantId, period.termStartDate]
      );
      studentCount = Number(enrollment?.studentCount || 0);
    }

    const quote = calculateTierQuote({
      studentCount,
      pricePerStudentKobo: Number(tier.pricePerStudentKobo),
      minimumInvoiceKobo: Number(tier.minimumInvoiceKobo),
    });

    const created = await queryOne(
      `insert into billing_quotes
         (school_id, tier_id, academic_year, term, term_start_date, student_count,
          price_per_student_kobo, minimum_invoice_kobo, total_kobo,
          enrollment_source, enrollment_snapshot_id,
          status, expires_at, created_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
               'quoted', now() + interval '30 minutes', $12)
       returning id, expires_at as "expiresAt", created_at as "createdAt"`,
      [tenantId, tier.id, settings.academicYear, settings.term, period.termStartDate,
        quote.studentCount, quote.pricePerStudentKobo, quote.minimumInvoiceKobo,
        quote.totalKobo, enrollmentSource, enrollmentSnapshotId, req.user.id]
    );

    res.status(201).json({
      quoteId: created.id,
      tier: { id: tier.id, code: tier.code, name: tier.name },
      academicYear: settings.academicYear,
      term: settings.term,
      termStartDate: period.termStartDate,
      enrollmentSource,
      ...quote,
      expiresAt: created.expiresAt,
    });
  });

  return router;
}

export default createBillingRouter();
