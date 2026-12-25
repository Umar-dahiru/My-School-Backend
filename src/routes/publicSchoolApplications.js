import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { queryOne, transaction, runWithPlatformContext } from '../db.js';
import { httpError } from '../middleware/errors.js';
import { clientIpKeyGenerator } from '../utils/clientIp.js';

const router = Router();

export const PUBLIC_SCHOOL_APPLICATION_RATE_LIMIT = Object.freeze({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: clientIpKeyGenerator,
  message: { error: 'Too many registration attempts. Try again later.' },
});
const limiter = rateLimit(PUBLIC_SCHOOL_APPLICATION_RATE_LIMIT);

const schema = z.object({
  schoolName: z.string().trim().min(2).max(160),
  academicYear: z.string().trim().min(4).max(20),
  address: z.string().trim().max(500).default(''),
  principal: z.string().trim().max(160).default('The Principal'),
  applicantName: z.string().trim().min(2).max(160),
  applicantEmail: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  applicantPhone: z.string().trim().max(40).default(''),
  password: z.string().min(12).max(128),
});

router.post('/', limiter, async (req, res) => {
  const input = schema.parse(req.body);
  const application = await runWithPlatformContext(async () => {
    const existingUser = await queryOne(
      'select id from users where lower(email) = $1 limit 1',
      [input.applicantEmail]
    );
    if (existingUser) {
      throw httpError(409, 'This email is already registered. Contact Nextech support if you need help.');
    }

    const passwordHash = await bcrypt.hash(input.password, 12);
    try {
      return await transaction(async (client) => {
        const result = await client.query(
          `insert into school_registration_applications
            (school_name, academic_year, address, principal, applicant_name,
             applicant_email, applicant_phone, admin_password_hash)
           values ($1, $2, $3, $4, $5, $6, $7, $8)
           returning id, school_name as "schoolName",
                     applicant_email as "applicantEmail", status,
                     created_at as "createdAt"`,
          [input.schoolName, input.academicYear, input.address, input.principal,
            input.applicantName, input.applicantEmail, input.applicantPhone, passwordHash]
        );
        return result.rows[0];
      });
    } catch (error) {
      if (error.code === '23505') {
        throw httpError(409, 'A pending application already exists for this email address.');
      }
      throw error;
    }
  });

  res.status(201).json({
    ok: true,
    application,
    message: 'Your application has been submitted. Nextech will review it before creating your school account.',
  });
});

export default router;