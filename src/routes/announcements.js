import express, { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../db.js';
import { adminOnly } from '../middleware/auth.js';
import { httpError } from '../middleware/errors.js';
import { logActivity } from '../utils/activity.js';
import { getPagination } from '../utils/filters.js';
import { config } from '../config.js';
import { isEmailConfigured, sendBlock } from '../services/email.js';
import { buildAnnouncementEmail } from '../services/emailTemplate.js';
import { ALLOWED_TYPES, MAX_FILES, MAX_FILE_BYTES, cleanFileName, detectFileType, logoFromDataUrl } from '../utils/attachments.js';
import { sanitizeHtml, visibleText } from '../utils/richHtml.js';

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
    sendEmail: z.boolean().default(false),
  })
  .superRefine((value, context) => {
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


// ---------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------
const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const EMAIL_PATTERN = /^\S+@\S+\.\S+$/;

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (character) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]
  ));
}


/**
 * Turn a Nigerian phone number into the international form WhatsApp needs.
 *   08031234567 -> 2348031234567     +234 803 123 4567 -> 2348031234567
 * Returns null when the number does not look valid.
 */
function toWhatsAppNumber(phone) {
  const digits = String(phone || '').replace(/\D/g, '');

  if (digits.startsWith('234') && digits.length === 13) return digits;
  if (digits.startsWith('0') && digits.length === 11) return `234${digits.slice(1)}`;
  if (digits.length === 10) return `234${digits}`;

  return null;
}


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


/**
 * Parents who should receive an announcement, one entry per parent.
 * Brothers and sisters with the same guardian phone or email are merged.
 */
async function findParents(announcement) {
  const params = [];
  const conditions = [`s.status = 'Active'`];

  if (announcement.audience === 'parents_level') {
    params.push(announcement.level);
    conditions.push(`c.level = $${params.length}`);
  }

  if (announcement.audience === 'parents_class') {
    params.push(announcement.classId);
    conditions.push(`s.class_id = $${params.length}`);
  }

  const { rows } = await query(
    `select s.id,
            s.full_name as student,
            s.guardian_name  as "guardianName",
            s.guardian_phone as phone,
            s.guardian_email as email
       from students s
       join classes c on c.id = s.class_id
      where ${conditions.join(' and ')}
      order by s.full_name`,
    params
  );

  const parents = new Map();

  for (const row of rows) {
    const whatsapp = toWhatsAppNumber(row.phone);
    const email = EMAIL_PATTERN.test(row.email || '') ? row.email.trim().toLowerCase() : '';
    const key = whatsapp || email || row.id;

    if (!parents.has(key)) {
      parents.set(key, {
        guardianName: row.guardianName,
        phone: row.phone,
        whatsapp,
        email,
        students: [],
      });
    }

    const parent = parents.get(key);

    parent.students.push(row.student);

    if (!parent.email && email) {
      parent.email = email;
    }
  }

  return [...parents.values()];
}


/**
 * Create one pending email row per unique parent email address.
 * Addresses are grouped into blocks of at most config.email.blockSize (100),
 * so a problem with one block never stops the others.
 */
async function queueEmails(announcementId, parents) {
  const emails = new Map();

  parents.forEach((parent) => {
    if (parent.email) emails.set(parent.email, parent.guardianName);
  });

  const { rows: existing } = await query(
    'select email from announcement_deliveries where announcement_id = $1',
    [announcementId]
  );

  const known = new Set(existing.map((row) => row.email));
  let position = known.size;

  for (const [email, guardianName] of emails) {
    if (known.has(email)) continue;

    const batch = Math.floor(position / config.email.blockSize) + 1;

    await query(
      `insert into announcement_deliveries (announcement_id, email, guardian_name, batch)
       values ($1, $2, $3, $4)
       on conflict (announcement_id, email) do nothing`,
      [announcementId, email, guardianName, batch]
    );

    position += 1;
  }

  return emails.size;
}


/**
 * The subject, plain text and HTML of an announcement email.
 * The layout lives in services/emailTemplate.js.
 */
function buildMessage(announcement, school, withLogo) {
  return buildAnnouncementEmail({
    title: announcement.title,
    body: announcement.body,
    bodyFormat: announcement.bodyFormat,
    schoolName: school.school_name,
    withLogo,
  });
}


/**
 * Send the waiting and failed emails of one announcement, one block at a time
 * (or only one block when onlyBatch is given). Runs in the background after the
 * request has already been answered.
 *
 * A block is ONE email with up to 100 parents in bcc. If a block fails, the
 * others still go out; the job only stops early when the Gmail account itself is
 * the problem (wrong password, daily limit) or two blocks fail in a row.
 */
const running = new Set();
const PAUSE_BETWEEN_BLOCKS_MS = 4000;

async function sendPendingEmails(announcementId, onlyBatch = null) {
  if (running.has(announcementId)) {
    return;
  }

  running.add(announcementId);

  try {
    const announcement = await queryOne(
      'select title, body, body_format as "bodyFormat" from announcements where id = $1',
      [announcementId]
    );

    if (!announcement) return;

    const school = await queryOne('select school_name, logo from settings');

    // The logo goes in the email header. Brevo cannot do inline pictures, so it is skipped there.
    const logo = config.email.provider === 'brevo' ? null : logoFromDataUrl(school.logo);
    const message = buildMessage(announcement, school, Boolean(logo));

    const { rows: files } = await query(
      `select filename, content_type as "contentType", data as content
         from announcement_attachments
        where announcement_id = $1
        order by created_at`,
      [announcementId]
    );

    const attachments = logo ? [logo, ...files] : files;

    const { rows: blocks } = await query(
      `select distinct batch
         from announcement_deliveries
        where announcement_id = $1
          and status in ('pending', 'failed')
          and ($2::int is null or batch = $2)
        order by batch`,
      [announcementId, onlyBatch]
    );

    let failedInARow = 0;

    for (const { batch } of blocks) {
      const { rows: deliveries } = await query(
        `select id, email
           from announcement_deliveries
          where announcement_id = $1 and batch = $2 and status in ('pending', 'failed')
          order by created_at`,
        [announcementId, batch]
      );

      try {
        const { rejected } = await sendBlock({
          fromName: school.school_name,
          ...message,
          attachments,
          recipients: deliveries.map((delivery) => delivery.email),
        });

        const refused = new Set(rejected.map((address) => String(address).toLowerCase()));
        const sentIds = deliveries.filter((d) => !refused.has(d.email)).map((d) => d.id);
        const refusedIds = deliveries.filter((d) => refused.has(d.email)).map((d) => d.id);

        if (sentIds.length > 0) {
          await query(
            `update announcement_deliveries set status = 'sent', error = '', sent_at = now() where id = any($1)`,
            [sentIds]
          );
        }

        if (refusedIds.length > 0) {
          await query(
            `update announcement_deliveries set status = 'failed', error = 'The mail server refused this address' where id = any($1)`,
            [refusedIds]
          );
        }

        failedInARow = 0;
      } catch (error) {
        await query(
          `update announcement_deliveries set status = 'failed', error = $2 where id = any($1)`,
          [deliveries.map((delivery) => delivery.id), String(error.message).slice(0, 300)]
        );

        failedInARow += 1;

        const accountProblem = error.code === 'EAUTH' || /5\.4\.5|daily user sending|quota|rate limit/i.test(error.message);

        if (accountProblem || failedInARow >= 2) {
          break; // the rest stay "pending" and can be sent later
        }
      }

      await sleep(PAUSE_BETWEEN_BLOCKS_MS); // gentle pace so Gmail does not block us
    }
  } finally {
    running.delete(announcementId);
  }
}


function startEmailJob(announcementId, onlyBatch = null) {
  setImmediate(() => {
    sendPendingEmails(announcementId, onlyBatch).catch((error) => console.error('Email job failed:', error));
  });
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
  const wantsEmail = input.sendEmail && forParents;

  if (input.audience === 'parents_class') {
    const classRow = await queryOne('select id from classes where id = $1', [input.classId]);

    if (!classRow) {
      throw httpError(404, 'Class not found.');
    }
  }

  if (wantsEmail && !isEmailConfigured()) {
    throw httpError(409, 'Email is not set up on the server yet. Post without email, or add the email settings first.');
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
             created_by, created_by_name, email_requested)
     values ($1, $2, $3, $4, $5, $6, $7, ($8::date + 1)::timestamptz, $9, $10, $11)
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
    ]
  );

  let recipients = null;

  if (forParents) {
    const parents = await findParents(created);

    recipients = {
      parents: parents.length,
      emails: 0,
      withoutEmail: parents.filter((parent) => !parent.email).length,
    };

    if (wantsEmail) {
      recipients.emails = await queueEmails(created.id, parents);
      startEmailJob(created.id);
    }
  }

  await logActivity(req.user, 'Announcement posted', `${created.title} (${AUDIENCE_LABELS[created.audience]})`);

  res.status(201).json({ id: created.id, recipients });
});


// Parents for an announcement, with WhatsApp numbers and email status (admin only).
router.get('/:id/recipients', adminOnly, async (req, res) => {
  const announcement = await queryOne(
    `select id, title, body, body_format as "bodyFormat", audience, level, class_id as "classId", email_requested as "emailRequested"
       from announcements where id = $1`,
    [req.params.id]
  );

  if (!announcement) {
    throw httpError(404, 'Announcement not found.');
  }

  if (!isParentAudience(announcement.audience)) {
    throw httpError(400, 'This announcement is for staff only, so it has no parent list.');
  }

  const parents = await findParents(announcement);

  const { rows: deliveries } = await query(
    'select email, status, error from announcement_deliveries where announcement_id = $1',
    [announcement.id]
  );

  const byEmail = new Map(deliveries.map((delivery) => [delivery.email, delivery]));

  const summary = {
    parents: parents.length,
    withEmail: parents.filter((parent) => parent.email).length,
    withoutEmail: parents.filter((parent) => !parent.email).length,
    withoutWhatsApp: parents.filter((parent) => !parent.whatsapp).length,
    sent: deliveries.filter((delivery) => delivery.status === 'sent').length,
    failed: deliveries.filter((delivery) => delivery.status === 'failed').length,
    pending: deliveries.filter((delivery) => delivery.status === 'pending').length,
  };

  const { rows: blocks } = await query(
    `select batch,
            count(*)::int                                        as total,
            count(*) filter (where status = 'sent')::int         as sent,
            count(*) filter (where status = 'failed')::int       as failed,
            count(*) filter (where status = 'pending')::int      as pending
       from announcement_deliveries
      where announcement_id = $1
      group by batch
      order by batch`,
    [announcement.id]
  );

  res.json({
    announcement,
    summary,
    blocks,
    blockSize: config.email.blockSize,
    emailConfigured: isEmailConfigured(),
    parents: parents.map((parent) => {
      const delivery = byEmail.get(parent.email);

      return {
        ...parent,
        emailStatus: !parent.email ? 'no email' : delivery ? delivery.status : 'not sent',
        emailError: delivery?.error || '',
      };
    }),
  });
});


// Send the emails now, or retry the ones that failed (admin only).
router.post('/:id/email', adminOnly, async (req, res) => {
  const announcement = await queryOne(
    `select id, title, audience, level, class_id as "classId" from announcements where id = $1`,
    [req.params.id]
  );

  if (!announcement) {
    throw httpError(404, 'Announcement not found.');
  }

  if (!isParentAudience(announcement.audience)) {
    throw httpError(400, 'Only parent announcements can be emailed.');
  }

  if (!isEmailConfigured()) {
    throw httpError(409, 'Email is not set up on the server yet.');
  }

  if (running.has(announcement.id)) {
    throw httpError(409, 'Emails for this announcement are already being sent. Wait a minute, then refresh.');
  }

  // Optional: send or retry just one block
  const { batch } = z.object({ batch: z.number().int().min(1).optional() }).parse(req.body || {});

  const parents = await findParents(announcement);

  await queueEmails(announcement.id, parents);
  await query('update announcements set email_requested = true where id = $1', [announcement.id]);

  const waiting = await queryOne(
    `select count(*)::int as total
       from announcement_deliveries
      where announcement_id = $1
        and status in ('pending', 'failed')
        and ($2::int is null or batch = $2)`,
    [announcement.id, batch ?? null]
  );

  startEmailJob(announcement.id, batch ?? null);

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
