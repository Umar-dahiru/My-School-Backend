import { Router } from 'express';
import { queryOne } from '../db.js';
import { adminOnly } from '../middleware/auth.js';
import { requireFeature } from '../utils/featureAccess.js';
import { loadAttention, loadCoverage } from '../utils/insights.js';

const router = Router();

router.use(adminOnly);
router.use(requireFeature('school_analytics'));


// The numbers for the "Needs attention" strip.
router.get('/attention', async (_req, res) => {
  res.json(await loadAttention());
});


// Classes and subjects that have nobody teaching them.
router.get('/coverage', async (_req, res) => {
  const settings = await queryOne('select academic_year as year from settings where school_id = $1', [_req.user.schoolId]);

  res.json({ year: settings.year, ...(await loadCoverage(settings.year)) });
});


export default router;
