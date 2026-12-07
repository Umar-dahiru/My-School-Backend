import { Router } from 'express';
import { queryOne } from '../db.js';
import { adminOnly } from '../middleware/auth.js';
import { loadAttention, loadCoverage } from '../utils/insights.js';

const router = Router();

router.use(adminOnly);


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
