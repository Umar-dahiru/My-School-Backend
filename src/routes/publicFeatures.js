import { Router } from 'express';
import { query as defaultQuery } from '../db.js';
import { httpError } from '../middleware/errors.js';

// Public read-only three-tier catalogue for the Nextech marketing site.
// Legacy per-feature prices are no longer published.
export function createPublicFeaturesRouter(dependencies = {}) {
  const { query = defaultQuery } = dependencies;
  const router = Router();

  router.get('/tiers', async (_req, res) => {
    const { rows } = await query(
      `select code, name,
              price_per_student_kobo as "pricePerStudentKobo",
              minimum_invoice_kobo as "minimumInvoiceKobo",
              currency, is_available as "isAvailable", sort_order as "sortOrder"
         from tiers
        order by sort_order`
    );
    res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    res.json({ data: rows });
  });

  router.get('/features', (_req, _res, next) => {
    next(httpError(410, 'Per-feature pricing has been retired. View the three Nextech subscription tiers instead.'));
  });

  return router;
}

export default createPublicFeaturesRouter();
