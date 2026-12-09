import { Router } from 'express';
import { query as defaultQuery } from '../db.js';

// Public, read-only pricing catalogue for the Nextech marketing site.
// Only active modules are published; draft/inactive platform entries stay private.
export function createPublicFeaturesRouter(dependencies = {}) {
  const { query = defaultQuery } = dependencies;
  const router = Router();

  router.get('/features', async (_req, res) => {
    const { rows } = await query(
      `select feature_key as "featureKey", name, description,
              price_per_term::float as "pricePerTerm", currency
         from saas_features
        where is_active = true
        order by name`
    );

    res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    res.json({ data: rows });
  });

  return router;
}

export default createPublicFeaturesRouter();
