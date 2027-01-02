import { Router } from 'express';
import { z } from 'zod';
import { query as defaultQuery, queryOne as defaultQueryOne, currentTenantId as defaultCurrentTenantId } from '../db.js';
import { requireRole } from '../middleware/auth.js';
import { resolveSubscriptionLifecycle, lagosDateParts } from '../utils/subscriptionLifecycle.js';
import { BILLING_SETTINGS } from '../config/billingSettings.js';
import { httpError } from '../middleware/errors.js';
import { calculateTierQuote } from '../utils/tierBilling.js';

export function createBillingRouter(dependencies = {}) {
  const {
    query = defaultQuery,
    queryOne = defaultQueryOne,
    currentTenantId = defaultCurrentTenantId,
    now = () => new Date(),
  } = dependencies;
  const router = Router();

  router.use(requireRole('admin'));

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
              ss.grace_ends_at as "graceEndsAt", ss.admin_suspended_at as "adminSuspendedAt",
              ss.pending_tier_id as "pendingTierId", pt.code as "pendingTierCode",
              pt.name as "pendingTierName", ss.created_at as "createdAt"
         from school_subscriptions ss
         join tiers t on t.id = ss.tier_id
         left join tiers pt on pt.id = ss.pending_tier_id
        where ss.school_id = $1
        order by ss.created_at desc
        limit 1`,
      [tenantId]
    );
    const lifecycle = resolveSubscriptionLifecycle(subscription, now());
    res.json({ subscription: subscription ? { ...subscription, lifecycle } : null, lifecycle });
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
    const pendingPlan = await queryOne(
      'select pending_tier_id as "pendingTierId" from school_subscriptions where school_id = $1 order by created_at desc limit 1',
      [tenantId]
    );
    const selectedTierId = pendingPlan?.pendingTierId || input.tierId;
    const tier = await queryOne(
      `select id, code, name, price_per_student_kobo as "pricePerStudentKobo",
              minimum_invoice_kobo as "minimumInvoiceKobo",
              availability_status as "availabilityStatus",
              (availability_status <> 'coming_soon') as "isAvailable"
         from tiers
        where id = $1`,
      [selectedTierId]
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

    // Reuse the school's existing quote/invoice for this term. This makes
    // retries safe and prevents multiple invoices for the same renewal.
    const outstanding = await queryOne(
      `select id as "quoteId", tier_id as "tierId", academic_year as "academicYear",
              term, term_start_date as "termStartDate", period_end_date as "periodEndDate",
              enrollment_source as "enrollmentSource", student_count as "studentCount",
              price_per_student_kobo as "pricePerStudentKobo",
              minimum_invoice_kobo as "minimumInvoiceKobo", total_kobo as "totalKobo",
              expires_at as "expiresAt", invoice_number as "invoiceNumber"
         from billing_quotes
        where school_id = $1 and academic_year = $2 and term = $3
          and (status in ('invoiced', 'payment_submitted', 'paid')
               or (status = 'quoted' and expires_at > $4))
        order by created_at desc
        limit 1`,
      [tenantId, settings.academicYear, settings.term, now()]
    );
    if (outstanding) {
      if (outstanding.tierId !== tier.id) {
        throw httpError(409, 'An invoice already exists for this term. Open the existing invoice below or contact Nextech before changing the plan.');
      }
      return res.status(200).json({
        ...outstanding,
        tier: { id: tier.id, code: tier.code, name: tier.name },
      });
    }

    const period = await queryOne(
      `select term_begins::text as "termStartDate", school_closes::text as "periodEndDate"
         from report_periods
        where school_id = $1 and academic_year = $2 and term = $3`,
      [tenantId, settings.academicYear, settings.term]
    );
    if (!period?.termStartDate || !period?.periodEndDate) {
      throw httpError(409, 'Set the current term start and school closing dates in Report Settings before requesting a subscription quote.');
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
         (school_id, tier_id, academic_year, term, term_start_date, period_end_date, student_count,
          price_per_student_kobo, minimum_invoice_kobo, total_kobo,
          enrollment_source, enrollment_snapshot_id,
          status, expires_at, created_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12,
               'quoted', now() + interval '30 minutes', $13)
       returning id, expires_at as "expiresAt", created_at as "createdAt"`,
      [tenantId, tier.id, settings.academicYear, settings.term, period.termStartDate, period.periodEndDate,
        quote.studentCount, quote.pricePerStudentKobo, quote.minimumInvoiceKobo,
        quote.totalKobo, enrollmentSource, enrollmentSnapshotId, req.user.id]
    );

    res.status(201).json({
      quoteId: created.id,
      tier: { id: tier.id, code: tier.code, name: tier.name },
      academicYear: settings.academicYear,
      term: settings.term,
      termStartDate: period.termStartDate,
      periodEndDate: period.periodEndDate,
      enrollmentSource,
      ...quote,
      expiresAt: created.expiresAt,
    });
  });


  router.get('/payment-instructions', async (_req, res) => {
    const tenantId = schoolId();
    const school = await queryOne('select school_code as "schoolCode" from schools where id = $1', [tenantId]);
    const number = String(BILLING_SETTINGS.whatsappNumber || '').replace(/[^0-9]/g, '');
    res.json({
      bankName: BILLING_SETTINGS.bankName,
      accountName: BILLING_SETTINGS.accountName,
      accountNumber: BILLING_SETTINGS.accountNumber,
      whatsappNumber: BILLING_SETTINGS.whatsappNumber,
      whatsappUrl: number ? 'https://wa.me/' + number : null,
      schoolCode: school?.schoolCode || null,
    });
  });

  router.post('/invoices', async (req, res) => {
    const input = z.object({ quoteId: z.string().uuid() }).strict().parse(req.body || {});
    const tenantId = schoolId();
    const quote = await queryOne(
      `select id, school_id as "schoolId", tier_id as "tierId", academic_year as "academicYear",
              term, term_start_date::text as "termStartDate", period_end_date::text as "periodEndDate",
              student_count as "studentCount", price_per_student_kobo as "pricePerStudentKobo",
              minimum_invoice_kobo as "minimumInvoiceKobo", total_kobo as "totalKobo",
              status, expires_at as "expiresAt", invoice_number as "invoiceNumber",
              payment_reference as "paymentReference", due_date::text as "dueDate", issued_at as "issuedAt"
         from billing_quotes where id = $1 and school_id = $2`,
      [input.quoteId, tenantId]
    );
    if (!quote) throw httpError(404, 'The subscription quote was not found.');
    if (quote.invoiceNumber) return res.status(200).json({ invoice: quote });
    if (quote.status !== 'quoted' || new Date(quote.expiresAt).getTime() <= now().getTime()) {
      throw httpError(409, 'This quote has expired. Calculate a new quote before creating an invoice.');
    }
    if (!quote.periodEndDate) throw httpError(409, 'The school closing date is required before creating an invoice.');
    const today = lagosDateParts(now());
    const todayText = [today.year, String(today.month).padStart(2, '0'), String(today.day).padStart(2, '0')].join('-');
    if (quote.periodEndDate < quote.termStartDate) throw httpError(409, 'The configured term closing date must be on or after its start date.');
    if (quote.periodEndDate < todayText) throw httpError(409, 'The configured term has already ended. Update Report Settings to the current term before creating an invoice.');
    const school = await queryOne('select school_code as "schoolCode" from schools where id = $1', [tenantId]);
    if (!school?.schoolCode) throw httpError(409, 'The school payment reference is not configured.');
    const sequence = await queryOne("select nextval('subscription_invoice_number_seq')::bigint as value");
    const year = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos', year: 'numeric' }).format(now());
    const invoiceNumber = 'NXT-INV-' + year + '-' + String(sequence.value).padStart(6, '0');
    const paymentReference = school.schoolCode + '-' + invoiceNumber;
    const invoice = await queryOne(
      `update billing_quotes
          set status = 'invoiced', invoice_number = $1, payment_reference = $2,
              due_date = term_start_date, issued_at = now()
        where id = $3 and school_id = $4 and status = 'quoted'
        returning id, tier_id as "tierId", academic_year as "academicYear", term,
                  term_start_date::text as "termStartDate", period_end_date::text as "periodEndDate",
                  student_count as "studentCount", price_per_student_kobo as "pricePerStudentKobo",
                  minimum_invoice_kobo as "minimumInvoiceKobo", total_kobo as "totalKobo",
                  status, invoice_number as "invoiceNumber", payment_reference as "paymentReference",
                  due_date as "dueDate", issued_at as "issuedAt"`,
      [invoiceNumber, paymentReference, quote.id, tenantId]
    );
    res.status(201).json({ invoice });
  });

  router.get('/invoices', async (_req, res) => {
    const tenantId = schoolId();
    const { rows } = await query(
      `select q.id, q.invoice_number as "invoiceNumber", q.payment_reference as "paymentReference",
              q.status, q.academic_year as "academicYear", q.term,
              q.term_start_date::text as "termStartDate", q.period_end_date::text as "periodEndDate",
              q.due_date::text as "dueDate", q.student_count as "studentCount",
              q.price_per_student_kobo as "pricePerStudentKobo",
              q.minimum_invoice_kobo as "minimumInvoiceKobo", q.total_kobo as "totalKobo",
              q.issued_at as "issuedAt", t.code as "tierCode", t.name as "tierName",
              t.availability_status as "tierAvailabilityStatus", t.is_available as "tierIsAvailable",
              p.id as "paymentId", p.status as "paymentStatus",
              p.receipt_number as "receiptNumber", p.receipt_issued_at as "receiptIssuedAt",
              p.reviewed_at as "confirmedAt"
         from billing_quotes q
         join tiers t on t.id = q.tier_id
         left join lateral (
           select * from payments p0 where p0.school_id = q.school_id and p0.quote_id = q.id
           order by p0.created_at desc limit 1
         ) p on true
        where q.school_id = $1 and q.invoice_number is not null
        order by q.issued_at desc, q.id desc
        limit 100`,
      [tenantId]
    );
    res.json({ data: rows });
  });

  router.post('/invoices/:invoiceId/paid', async (req, res) => {
    const { invoiceId } = z.object({ invoiceId: z.string().uuid() }).parse(req.params);
    const tenantId = schoolId();
    const invoice = await queryOne(
      `select id, tier_id as "tierId", student_count as "studentCount",
              total_kobo as "totalKobo", payment_reference as "paymentReference",
              status, invoice_number as "invoiceNumber"
         from billing_quotes where id = $1 and school_id = $2`,
      [invoiceId, tenantId]
    );
    if (!invoice?.invoiceNumber) throw httpError(404, 'Invoice not found.');
    if (invoice.status === 'paid') throw httpError(409, 'This invoice has already been paid and confirmed.');
    const existing = await queryOne(
      `select id, status, receipt_number as "receiptNumber"
         from payments where school_id = $1 and quote_id = $2
        order by created_at desc limit 1`,
      [tenantId, invoiceId]
    );
    if (existing?.status === 'pending_review') {
      return res.json({ status: 'waiting_for_confirmation', paymentId: existing.id, receiptNumber: null });
    }
    if (!BILLING_SETTINGS.bankName?.trim() ||
        !BILLING_SETTINGS.accountName?.trim() ||
        !BILLING_SETTINGS.accountNumber?.trim()) {
      throw httpError(503, 'Nextech has not configured bank transfer details yet. Do not submit payment until the official details are available.');
    }
    if (!['invoiced', 'payment_submitted'].includes(invoice.status)) {
      throw httpError(409, 'Create a current invoice before submitting payment.');
    }
    const current = await queryOne(
      `select id from school_subscriptions where school_id = $1
        order by created_at desc limit 1`,
      [tenantId]
    );
    const payment = await queryOne(
      `insert into payments
         (school_id, quote_id, subscription_id, tier_id, student_count, amount_kobo,
          payment_reference, status, created_by)
       values ($1, $2, $3, $4, $5, $6, $7, 'pending_review', $8)
       returning id, status`,
      [tenantId, invoiceId, current?.id || null, invoice.tierId, invoice.studentCount,
        invoice.totalKobo, invoice.paymentReference, req.user.id]
    );
    await queryOne(
      `update billing_quotes set status = 'payment_submitted'
        where school_id = $1 and id = $2 returning id`,
      [tenantId, invoiceId]
    );
    res.status(201).json({ status: 'waiting_for_confirmation', paymentId: payment.id, receiptNumber: null });
  });

  router.get('/notifications', async (req, res) => {
    const tenantId = schoolId();
    const { rows } = await query(
      `select id, kind, title, body, read_at as "readAt", created_at as "createdAt"
         from school_notifications
        where school_id = $1 and target_user_id = $2
        order by created_at desc limit 50`,
      [tenantId, req.user.id]
    );
    res.json({ data: rows });
  });

  router.post('/notifications/:notificationId/read', async (req, res) => {
    const { notificationId } = z.object({ notificationId: z.string().uuid() }).parse(req.params);
    const tenantId = schoolId();
    const result = await queryOne(
      `update school_notifications set read_at = coalesce(read_at, now())
        where id = $1 and school_id = $2 and target_user_id = $3
        returning id, read_at as "readAt"`,
      [notificationId, tenantId, req.user.id]
    );
    if (!result) throw httpError(404, 'Notification not found.');
    res.json(result);
  });

  return router;
}

export default createBillingRouter();
