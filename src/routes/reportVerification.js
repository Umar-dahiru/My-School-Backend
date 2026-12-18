import { Router } from 'express';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { queryOne } from '../db.js';
import { httpError } from '../middleware/errors.js';

const router=Router();
const tokenSchema=z.string().regex(/^[A-Za-z0-9_-]{43}$/);

router.get('/:token',async(req,res)=>{
  const token=tokenSchema.safeParse(req.params.token);
  if(!token.success)throw httpError(404,'This report verification link is invalid or unavailable.');
  const tokenHash=createHash('sha256').update(token.data).digest('hex');
  const result=await queryOne(
    'select school_name as school,student_name as name,class_name as class,term,academic_year as session,average from report_card_verification_lookup($1)',
    [tokenHash]
  );
  if(!result)throw httpError(404,'This report verification link is invalid or unavailable.');
  res.set('Cache-Control','no-store');
  res.json({verified:true,...result});
});

export default router;
