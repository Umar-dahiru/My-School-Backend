import express, { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../db.js';
import { adminOnly } from '../middleware/auth.js';
import { httpError } from '../middleware/errors.js';
import { logActivity } from '../utils/activity.js';
import { getPagination } from '../utils/filters.js';
import { config } from '../config.js';
import { isEmailConfigured, sendBlock } from '../services/email.js';
import { isSmsConfigured } from '../services/textflow.js';
import { findParents, findStaff } from '../services/recipients.js';
import { queueAnnouncementEmails, queueAnnouncementSms } from '../services/queues.js';
import { buildEmailMessage, isRunning, logoForEmail, startEmailJob, startSmsJob } from '../services/channelJobs.js';
import { ALLOWED_TYPES, MAX_FILES, MAX_FILE_BYTES, cleanFileName, detectFileType } from '../utils/attachments.js';
import { sanitizeHtml, visibleText } from '../utils/richHtml.js';
import { describeEmailError } from '../utils/emailErrors.js';
import { MAX_SMS_CHARS } from '../utils/smsText.js';

const router = Router();


// ---------------------------------------------------------------
// Who an announcement is for
//   staff        - admins and teachers
//   teachers     - teachers only
//   admins       - admins only
//   parents_*    - parents (all, one level, or one class)
// Parents have no login. They get the message by email or WhatsApp.
// ---------------------------------------------------------------
const AUDIENCES = ['staff', 'teachers', 'admins', 'parents_all', 'parents_level', 'parents_class'];
const LEVELS = ['Nursery', 'Primary', 'JSS', 'SSS'];

const AUDIENCE_LABELS = {
  staff: 'All staff',
  teachers: 'Teachers only',
  admins: 'Admins only',
  parents_all: 'All parents',
  parents_level: 'Parents of one level',
  parents_class: 'Parents of one class',
};

const isParentAudience = (audience) => audience.startsWith('parents_');

const createSchema = z
  .object({
    title: z.string().trim().min(1, 'Required').max(150),
    body: z.string().trim().min(1, 'Write a message first.').max(60000),
    // "html" = written in the visual editor, "text" = plain text
    bodyFormat: z.enum(['text', 'html']).default('text'),
    audience: z.enum(AUDIENCES),
    level: z.enum(LEVELS).nullable().optional(),
    classId: z.string().uuid().nullable().optional(),
    pinned: z.boolean().default(false),
    expiresAt: z.preprocess((value) => (value === '' ? null : value), z.string().date().nullable().optional()),
    sendEmail: z.boolean().default(false), // older pages: same as channels.email

    // How it is sent. Staff get it in the app and (optionally) by email.
    // Parents can get email, SMS and a voice call.
    channels: z.object({
      email: z.boolean().default(false),
      sms: z.boolean().default(false),
      voice: z.boolean().default(false),
    }).default({}),
    smsText: z.string().trim().max(MAX_SMS_CHARS, `The SMS is too long (${MAX_SMS_CHARS} characters at most).`).default(''),

    // true = save only; the page starts sending after the files are attached
    deferSend: z.boolean().default(false),
  })
  .superRefine((value, context) => {
    const forParents = value.audience.startsWith('parents_');

    if ((value.channels.sms || value.channels.voice) && !forParents) {
      context.addIssue({ code: 'custom', path: ['channels'], message: 'SMS and voice calls are only for parents.' });
    }

    if (value.channels.sms && value.smsText === '') {
      context.addIssue({ code: 'custom', path: ['smsText'], message: 'Write the SMS text.' });
    }

    if (value.bodyFormat === 'text' && value.body.length > 5000) {
      context.addIssue({ code: 'custom', path: ['body'], message: 'The message is too long (5000 characters at most).' });
    }

    if (value.audience === 'parents_level' && !value.level) {
      context.addIssue({ code: 'custom', path: ['level'], message: 'Choose a level' });
    }

    if (value.audience === 'parents_class' && !value.classId) {
      context.addIssue({ code: 'custom', path: ['classId'], message: 'Choose a class' });
    }
  });


/**
 * Which announcements this person may see.
 * Admins see everything. Teachers see staff and teacher notices, school-wide
 * parent notices, and parent notices for the classes and levels they teach.
 * $1 is always the user's id.
 */
function visibleTo(user) {
  if (user.role === 'admin') {
    // $1 is referenced so the user id parameter is always used by the query
    return { conditions: ['$1::uuid is not null'], params: [user.id] };
  }

  return {
    params: [user.id],
    conditions: [
      '(a.expires_at is null or a.expires_at > now())',
      `(
        a.audience in ('staff', 'teachers', 'parents_all')
        or (a.audience = 'parents_class' and a.class_id in (
              select class_id from teacher_assignments
               where teacher_id = $1 and status = 'active'))
        or (a.audience = 'parents_level' and a.level in (
              select c.level from teacher_assignments ta
                join classes c on c.id = ta.class_id
               where ta.teacher_id = $1 and ta.status = 'active'))
      )`,
    ],
  };
}


// ---------------------------------------------------------------
// Routes
// ---------------------------------------------------------------

// List announcements for the signed-in person.
router.get('/', async (req, res) => {
  const { page, limit, offset } = getPagination(req, 50);
  const { conditions, params } = visibleTo(req.user);
  const where = conditions.length ? `where ${conditions.join(' and ')}` : '';

  const count = await queryOne(`select count(*)::int as total from announcements a ${where}`, params);

  const { rows } = await query(
    `select a.id,
            a.title,
            a.body,
            a.body_format             as "bodyFormat",
            a.audience,
            a.level,
            a.class_id                as "classId",
            c.name                    as "className",
            a.pinned,
            a.expires_at              as "expiresAt",
            a.created_by_name         as "createdByName",
            a.created_at              as "createdAt",
            a.email_requested         as "emailRequested",
            a.sms_requested           as "smsRequested",
            a.voice_requested         as "voiceRequested",
            a.voice_sent_at           as "voiceSentAt",
            (select count(*)::int from announcement_deliveries d where d.announcement_id = a.id)                         as "emailTotal",
            (select count(*)::int from announcement_deliveries d where d.announcement_id = a.id and d.status = 'sent')   as "emailSent",
            (select count(*)::int from announcement_sms m where m.announcement_id = a.id)                                as "smsTotal",
            (select count(*)::int from announcement_sms m where m.announcement_id = a.id and m.status = 'sent')          as "smsSent",
            (a.expires_at is not null and a.expires_at <= now()) as expired,
            not exists (select 1 from announcement_reads r
                         where r.announcement_id = a.id and r.user_id = $1) as unread
       from announcements a
       left join classes c on c.id = a.class_id
       ${where}
      order by a.pinned desc, a.created_at desc
      limit ${limit} offset ${offset}`,
    params
  );

  // File names only (the files themselves are downloaded one at a time).
  const files = rows.length === 0 ? [] : (await query(
    `select id, announcement_id as "announcementId", filename, content_type as "contentType", size
       from announcement_attachments
      where announcement_id = any($1::uuid[])
      order by created_at`,
    [rows.map((row) => row.id)]
  )).rows;

  res.json({
    data: rows.map((row) => ({
      ...row,
      audienceLabel: AUDIENCE_LABELS[row.audience],
      attachments: files.filter((file) => file.announcementId === row.id),
    })),
    total: count.total,
    page,
    limit,
  });
});


router.get('/unread-count', async (req, res) => {
  const { conditions, params } = visibleTo(req.user);

  conditions.push('(a.expires_at is null or a.expires_at > now())');
  conditions.push(
    `not exists (select 1 from announcement_reads r where r.announcement_id = a.id and r.user_id = $1)`
  );

  const row = await queryOne(
    `select count(*)::int as count from announcements a where ${conditions.join(' and ')}`,
    params
  );

  res.json({ count: row.count });
});


router.post('/read', async (req, res) => {
  const { ids } = z.object({ ids: z.array(z.string().uuid()).max(200) }).parse(req.body);

  if (ids.length > 0) {
    await query(
      `insert into announcement_reads (announcement_id, user_id)
       select unnest($1::uuid[]), $2
       on conflict do nothing`,
      [ids, req.user.id]
    );
  }

  res.json({ ok: true });
});


// Post a new announcement (admin only).
router.post('/', adminOnly, async (req, res) => {
  const input = createSchema.parse(req.body);
  const forParents = isParentAudience(input.audience);

  const wantsEmail = input.channels.email || input.sendEmail;
  const wantsSms = forParents && input.channels.sms;
  const wantsVoice = forParents && input.channels.voice;

  if (input.audience === 'parents_class') {
    const classRow = await queryOne('select id from classes where id = $1', [input.classId]);

    if (!classRow) {
      throw httpError(404, 'Class not found.');
    }
  }

  if (wantsEmail && !isEmailConfigured()) {
    throw httpError(409, 'Email is not set up on the server yet. Send without email, or add the email settings first.');
  }

  if (wantsSms && !isSmsConfigured()) {
    throw httpError(409, 'SMS is not set up on the server yet. Add TEXTFLOW_API_TOKEN to .env, or send without SMS.');
  }

  // A message from the visual editor is cleaned here no matter what the browser sent.
  let body = input.body;

  if (input.bodyFormat === 'html') {
    body = sanitizeHtml(body);

    const words = visibleText(body);

    if (words === '') {
      throw httpError(400, 'Write a message first.');
    }

    if (words.length > 5000) {
      throw httpError(400, 'The message is too long (5000 characters at most).');
    }
  }

  const created = await queryOne(
    `insert into announcements
            (title, body, body_format, audience, level, class_id, pinned, expires_at,
             created_by, created_by_name, email_requested, sms_requested, voice_requested, sms_text)
     values ($1, $2, $3, $4, $5, $6, $7, ($8::date + 1)::timestamptz, $9, $10, $11, $12, $13, $14)
     returning id, title, audience, level, class_id as "classId"`,
    [
      input.title,
      body,
      input.bodyFormat,
      input.audience,
      input.audience === 'parents_level' ? input.level : null,
      input.audience === 'parents_class' ? input.classId : null,
      input.pinned,
      input.expiresAt || null,
      req.user.id,
      req.user.name,
      wantsEmail,
      wantsSms,
      wantsVoice,
      wantsSms ? input.smsText : '',
    ]
  );

  // Who will get it
  let recipients;

  if (forParents) {
    const parents = await findParents(created);

    recipients = {
      parents: parents.length,
      emails: 0,
      sms: 0,
      withoutEmail: parents.filter((parent) => !parent.email).length,
      withoutPhone: parents.filter((parent) => !parent.sms).length,
    };
  } else {
    const staff = await findStaff(created);

    recipients = { staff: staff.length, emails: 0, withoutEmail: staff.filter((person) => !person.email).length };
  }

  // Start sending now, unless the page will attach files first and then call /:id/send.
  if (!input.deferSend) {
    if (wantsEmail) {
      recipients.emails = await queueAnnouncementEmails(created);
      startEmailJob(created.id);
    }

    if (wantsSms) {
      recipients.sms = await queueAnnouncementSms(created);
      startSmsJob(created.id);
    }
  }

  const how = [wantsEmail && 'email', wantsSms && 'SMS', wantsVoice && 'voice'].filter(Boolean).join(', ');

  await logActivity(req.user, 'Announcement posted', `${created.title} (${AUDIENCE_LABELS[created.audience]})${how ? `, by ${how}` : ''}`);

  res.status(201).json({ id: created.id, recipients });
});


// Who an announcement goes to, and how each channel is doing (admin only).
router.get('/:id/recipients', adminOnly, async (req, res) => {
  const announcement = await queryOne(
    `select id, title, body, body_format as "bodyFormat", audience, level, class_id as "classId",
            email_requested as "emailRequested", sms_requested as "smsRequested",
            voice_requested as "voiceRequested", sms_text as "smsText",
            voice_sent_at as "voiceSentAt", email_note as "emailNote", sms_note as "smsNote"
       from announcements where id = $1`,
    [req.params.id]
  );

  if (!announcement) {
    throw httpError(404, 'Announcement not found.');
  }

  const forParents = isParentAudience(announcement.audience);

  // Staff are shown in the same shape as parents.
  const people = forParents
    ? await findParents(announcement)
    : (await findStaff(announcement)).map((person) => ({
        guardianName: person.name, phone: '', sms: null, whatsapp: null, email: person.email, students: [person.role],
      }));

  const { rows: deliveries } = await query(
    'select email, status, error from announcement_deliveries where announcement_id = $1',
    [announcement.id]
  );

  const { rows: texts } = await query(
    'select phone, status, error, cost::float as cost from announcement_sms where announcement_id = $1',
    [announcement.id]
  );

  const byEmail = new Map(deliveries.map((delivery) => [delivery.email, delivery]));
  const byPhone = new Map(texts.map((text) => [text.phone, text]));
  const count = (rows, status) => rows.filter((row) => row.status === status).length;

  const summary = {
    parents: people.length,
    withEmail: people.filter((person) => person.email).length,
    withoutEmail: people.filter((person) => !person.email).length,
    withPhone: people.filter((person) => person.sms).length,
    withoutPhone: people.filter((person) => !person.sms).length,
    withoutWhatsApp: people.filter((person) => !person.whatsapp).length,
    sent: count(deliveries, 'sent'),
    failed: count(deliveries, 'failed'),
    pending: count(deliveries, 'pending'),
    sms: {
      sent: count(texts, 'sent'),
      failed: count(texts, 'failed'),
      pending: count(texts, 'pending'),
      cost: texts.reduce((sum, text) => sum + text.cost, 0),
    },
  };

  const blocksOf = async (table) => (await query(
    `select batch,
            count(*)::int                                        as total,
            count(*) filter (where status = 'sent')::int         as sent,
            count(*) filter (where status = 'failed')::int       as failed,
            count(*) filter (where status = 'pending')::int      as pending
       from ${table}
      where announcement_id = $1
      group by batch
      order by batch`,
    [announcement.id]
  )).rows;

  const audio = await queryOne(
    'select filename, size from announcement_audio where announcement_id = $1',
    [announcement.id]
  );

  res.json({
    announcement,
    kind: forParents ? 'parents' : 'staff',
    summary,
    blocks: await blocksOf('announcement_deliveries'),
    smsBlocks: await blocksOf('announcement_sms'),
    blockSize: config.email.blockSize,
    emailConfigured: isEmailConfigured(),
    smsConfigured: isSmsConfigured(),
    audio: audio || null,
    parents: people.map((person) => {
      const delivery = byEmail.get(person.email);
      const text = person.sms ? byPhone.get(person.sms) : null;

      return {
        ...person,
        emailStatus: !person.email ? 'no email' : delivery ? delivery.status : 'not sent',
        emailError: delivery?.error || '',
        smsStatus: !forParents ? '' : !person.sms ? 'no number' : text ? text.status : 'not sent',
        smsError: text?.error || '',
      };
    }),
  });
});


// Send ONE test email to the admin who is logged in. If it fails, say exactly why.
router.post('/email-test', adminOnly, async (req, res) => {
  if (!isEmailConfigured()) {
    throw httpError(409, 'Email is not set up yet. Fill in the email settings in .env and restart the server.');
  }

  if (!req.user.email) {
    throw httpError(400, 'Your account has no email address to send the test to.');
  }

  const school = await queryOne('select school_name, logo from settings');
  const logo = logoForEmail(school);

  const message = buildEmailMessage(
    {
      title: 'Test email',
      body: '<p>This is a test email from your school system. If you can read this, email sending works.</p>',
      bodyFormat: 'html',
    },
    school,
    logo.options
  );

  try {
    await sendBlock({
      fromName: school.school_name,
      ...message,
      attachments: logo.attachments,
      recipients: [req.user.email],
    });
  } catch (error) {
    throw httpError(502, describeEmailError(error));
  }

  res.json({ ok: true, sentTo: req.user.email, provider: config.email.provider });
});


// Send the emails now, or retry the ones that failed (admin only). Works for parents and staff.
router.post('/:id/email', adminOnly, async (req, res) => {
  const announcement = await queryOne(
    `select id, title, audience, level, class_id as "classId" from announcements where id = $1`,
    [req.params.id]
  );

  if (!announcement) {
    throw httpError(404, 'Announcement not found.');
  }

  if (!isEmailConfigured()) {
    throw httpError(409, 'Email is not set up on the server yet.');
  }

  if (isRunning('email', announcement.id)) {
    throw httpError(409, 'Emails for this announcement are already being sent. Wait a minute, then refresh.');
  }

  // Optional: send or retry just one block
  const { batch } = z.object({ batch: z.number().int().min(1).optional() }).parse(req.body || {});

  await queueAnnouncementEmails(announcement);
  await query('update announcements set email_requested = true where id = $1', [announcement.id]);

  const waiting = await queryOne(
    `select count(*)::int as total
       from announcement_deliveries
      where announcement_id = $1
        and status in ('pending', 'failed')
        and ($2::int is null or batch = $2)`,
    [announcement.id, batch ?? null]
  );

  startEmailJob(announcement.id, { onlyBatch: batch ?? null });

  await logActivity(req.user, 'Announcement emailed', `${announcement.title}: ${waiting.total} email(s) queued`);

  res.json({ queued: waiting.total });
});


// Attach an image or PDF to an announcement (admin only).
// The file is sent as the raw request body: POST /:id/attachments?name=report.pdf
router.post(
  '/:id/attachments',
  adminOnly,
  express.raw({ type: ALLOWED_TYPES, limit: MAX_FILE_BYTES + 1024 }),
  async (req, res) => {
    const announcement = await queryOne('select id from announcements where id = $1', [req.params.id]);

    if (!announcement) {
      throw httpError(404, 'Announcement not found.');
    }

    const file = Buffer.isBuffer(req.body) ? req.body : null;

    if (!file || file.length === 0) {
      throw httpError(400, 'Choose a PDF or an image (PNG, JPG, GIF or WEBP).');
    }

    const type = detectFileType(file);

    if (!type) {
      throw httpError(400, 'That file is not a valid PDF or image.');
    }

    const existing = await queryOne(
      'select count(*)::int as total from announcement_attachments where announcement_id = $1',
      [announcement.id]
    );

    if (existing.total >= MAX_FILES) {
      throw httpError(409, `An announcement can have at most ${MAX_FILES} files.`);
    }

    const name = Array.isArray(req.query.name) ? req.query.name[0] : req.query.name;

    const saved = await queryOne(
      `insert into announcement_attachments (announcement_id, filename, content_type, size, data)
       values ($1, $2, $3, $4, $5)
       returning id, filename, content_type as "contentType", size`,
      [announcement.id, cleanFileName(name, type), type, file.length, file]
    );

    res.status(201).json(saved);
  }
);


// Download one attached file (anyone who is allowed to see the announcement).
router.get('/:id/attachments/:fileId', async (req, res) => {
  const { conditions, params } = visibleTo(req.user);

  params.push(req.params.id);

  const allowed = await queryOne(
    `select 1 from announcements a where ${conditions.join(' and ')} and a.id = $${params.length}`,
    params
  );

  if (!allowed) {
    throw httpError(404, 'Announcement not found.');
  }

  const file = await queryOne(
    `select filename, content_type as "contentType", data
       from announcement_attachments
      where id = $1 and announcement_id = $2`,
    [req.params.fileId, req.params.id]
  );

  if (!file) {
    throw httpError(404, 'File not found.');
  }

  res.setHeader('Content-Type', file.contentType);
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(file.data);
});


router.delete('/:id', adminOnly, async (req, res) => {
  const removed = await queryOne('delete from announcements where id = $1 returning title', [req.params.id]);

  if (!removed) {
    throw httpError(404, 'Announcement not found.');
  }

  await logActivity(req.user, 'Announcement deleted', removed.title);

  res.json({ ok: true });
});


export default router;
