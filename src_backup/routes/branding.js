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


// Public: the school logo as a picture, for the header of emails (needs PUBLIC_API_URL).
router.get('/logo', async (_req, res) => {
  const row = await queryOne('select logo from settings');
  const match = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/.exec(row?.logo || '');

  if (!match) {
    return res.status(404).json({ error: 'The school has no logo.' });
  }

  res.set('Content-Type', match[1]);
  res.set('Cache-Control', 'public, max-age=3600');
  res.send(Buffer.from(match[2], 'base64'));
});


export default router;
