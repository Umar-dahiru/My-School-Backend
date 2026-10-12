import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../db.js';
import { adminOnly } from '../middleware/auth.js';
import { logActivity } from '../utils/activity.js';

const router = Router();


const SELECT_SETTINGS = `
  select school_name    as "schoolName",
         address,
         academic_year  as "academicYear",
         current_term   as "currentTerm",
         principal
    from settings
`;

const settingsSchema = z.object({
  schoolName: z.string().min(1),
  address: z.string().default(''),
  academicYear: z.string().regex(/^\d{4}\/\d{4}$/, 'Use the format 2025/2026'),
  currentTerm: z.enum(['First Term', 'Second Term', 'Third Term']),
  principal: z.string().default('The Principal'),
});


router.get('/', async (_req, res) => {
  res.json(await queryOne(SELECT_SETTINGS));
});


router.put('/', adminOnly, async (req, res) => {
  const input = settingsSchema.parse(req.body);

  await query(
    `update settings
        set school_name = $1, address = $2, academic_year = $3,
            current_term = $4, principal = $5`,
    [input.schoolName, input.address, input.academicYear, input.currentTerm, input.principal]
  );

  await logActivity(req.user, 'Settings updated', `${input.academicYear}, ${input.currentTerm}`);

  res.json(await queryOne(SELECT_SETTINGS));
});


export default router;
