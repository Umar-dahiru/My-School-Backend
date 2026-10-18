import { Router } from 'express';
import { queryOne } from '../db.js';

const router = Router();


// Public: the login page needs the school name and logo before anyone signs in.
router.get('/branding', async (_req, res) => {
  const brand = await queryOne(
    `select school_name as "schoolName",
            short_name  as "shortName",
            logo
       from settings`
  );

  res.set('Cache-Control', 'public, max-age=300');
  res.json(brand);
});


export default router;
