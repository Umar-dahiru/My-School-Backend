import { Router } from 'express';
import { adminOnly } from '../middleware/auth.js';
import { httpError } from '../middleware/errors.js';

const router = Router();
router.use(adminOnly);

// Demo reset is intentionally unavailable in the multi-tenant application.
// A school administrator must never be able to wipe data belonging to other schools.
router.post('/reset-demo', async (_req, _res) => {
  throw httpError(403, 'Demo reset is disabled for multi-tenant Nextech SMS.');
});

export default router;
