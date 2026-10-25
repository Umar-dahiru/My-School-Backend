import { Router } from 'express';
import { config } from '../config.js';
import { adminOnly } from '../middleware/auth.js';
import { httpError } from '../middleware/errors.js';
import { resetDemoData } from '../scripts/seed.js';

const router = Router();


// Wipes everything and re-creates the demo data.
// Only works when ALLOW_DEMO_RESET=true. Keep this off in real use.
router.post('/reset-demo', adminOnly, async (_req, res) => {
  if (!config.allowDemoReset) {
    throw httpError(403, 'Demo reset is disabled on this server (set ALLOW_DEMO_RESET=true).');
  }

  await resetDemoData();

  res.json({ ok: true, note: 'Data reset. Sign in again with the demo accounts.' });
});


export default router;
