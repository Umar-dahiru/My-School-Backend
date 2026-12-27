import { Router } from 'express';
import { createHash } from 'node:crypto';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { queryOne } from '../db.js';
import { httpError } from '../middleware/errors.js';
import { clientIpKeyGenerator } from '../utils/clientIp.js';
import { currentStudentPhotoStorage } from '../utils/studentPhotoStorage.js';

const router=Router();
const tokenSchema=z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export const REPORT_VERIFICATION_RATE_LIMIT = Object.freeze({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
});

const verificationLimiter = rateLimit({
  ...REPORT_VERIFICATION_RATE_LIMIT,
  keyGenerator: clientIpKeyGenerator,
  message: { error: 'Too many verification requests. Please try again later.' },
});

router.get('/:token',verificationLimiter,async(req,res)=>{
  res.set('Cache-Control','no-store');
  const token=tokenSchema.safeParse(req.params.token);
  if(!token.success)throw httpError(404,'This report verification link is invalid or unavailable.');
  const tokenHash=createHash('sha256').update(token.data).digest('hex');
  const result=await queryOne(
    'select school_name as school,student_name as name,class_name as class,term,academic_year as "session",issued_at as "issuedAt",brand_color as "brandColor",revoked_at as "revokedAt" from report_card_verification_lookup($1)',
    [tokenHash]
  );
  if(!result)throw httpError(404,'This report verification link is invalid or unavailable.');
  if(result.revokedAt){
    return res.json({verified:false,status:'outdated',school:result.school,name:result.name,class:result.class,term:result.term,session:result.session,issuedAt:result.issuedAt});
  }

  // Only look up the photo after the public token has been verified. The
  // public SQL lookup remains restricted to non-sensitive report metadata.
  const photo = await queryOne(
    'select report_card_verification_photo_path($1) as path',
    [tokenHash]
  );
  let photoDataUrl = null;
  if (photo?.path) {
    const storage = currentStudentPhotoStorage();
    if (storage) {
      try {
        const bytes = await storage.get(photo.path);
        if (bytes?.length) photoDataUrl = `data:image/jpeg;base64,${Buffer.from(bytes).toString('base64')}`;
      } catch {
        // Photo display is optional; verification metadata remains available
        // when the KV read is temporarily unavailable.
      }
    }
  }
  res.json({verified:true,...result,photo:photoDataUrl});
});

export default router;
