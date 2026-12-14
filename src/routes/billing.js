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

  router.get('/tiers', async (_req, res) => {
    const { rows } = await query(
      `select id, code, name,
              price_per_student_kobo as "pricePerStudentKobo",
              minimum_invoice_kobo as "minimumInvoiceKobo",
              currency, is_available as "isAvailable", sort_order as "sortOrder"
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
              minimum_invoice_kobo as "minimumInvoiceKobo", is_available as "isAvailable"
         from tiers
        where id = $1`,
      [input.tierId]
    );
    if (!tier) throw httpError(404, 'Subscription tier not found.');
    if (!tier.isAvailable || tier.code === 'tier_3') {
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

    const enrollment = await queryOne(
      `select count(*)::int as "studentCount"
         from students
        where school_id = $1
          and status = 'Active'
          -- Legacy student rows have no created_at column. A missing admission
          -- date is treated as pre-term enrollment; dated admissions after the
          -- term began are excluded from this term's billing snapshot.
          and (admission_date is null or admission_date <= $2::date)`,
      [tenantId, period.termStartDate]
    );
    const quote = calculateTierQuote({
      studentCount: Number(enrollment?.studentCount || 0),
      pricePerStudentKobo: Number(tier.pricePerStudentKobo),
      minimumInvoiceKobo: Number(tier.minimumInvoiceKobo),
    });

    const created = await queryOne(
      `insert into billing_quotes
         (school_id, tier_id, academic_year, term, term_start_date, student_count,
          price_per_student_kobo, minimum_invoice_kobo, total_kobo,
          status, expires_at, created_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'quoted', now() + interval '30 minutes', $10)
       returning id, expires_at as "expiresAt", created_at as "createdAt"`,
      [tenantId, tier.id, settings.academicYear, settings.term, period.termStartDate,
        quote.studentCount, quote.pricePerStudentKobo, quote.minimumInvoiceKobo,
        quote.totalKobo, req.user.id]
    );

    res.status(201).json({
      quoteId: created.id,
      tier: { id: tier.id, code: tier.code, name: tier.name },
      academicYear: settings.academicYear,
      term: settings.term,
      termStartDate: period.termStartDate,
      ...quote,
      expiresAt: created.expiresAt,
    });
  });

  return router;
}

export default createBillingRouter();
