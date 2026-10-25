import express, { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../db.js';
import { adminOnly } from '../middleware/auth.js';
import { httpError } from '../middleware/errors.js';
import { config } from '../config.js';
import { logActivity } from '../utils/activity.js';
import { normalizePhone } from '../utils/phone.js';
import { AUDIO_TYPES, MAX_AUDIO_BYTES, cleanAudioName, detectAudioType } from '../utils/attachments.js';
import { emailProviderInfo, isEmailConfigured } from '../services/email.js';
import { emailQuotaLeft } from '../services/deliveryStores.js';
import { findParents, findStaff } from '../services/recipients.js';
import { queueAnnouncementEmails, queueAnnouncementSms } from '../services/queues.js';
import { isRunning, startEmailJob, startSmsJob } from '../services/channelJobs.js';
import {
  describeSmsError,
  getAccount,
  getBalance,
  getBatchStatus,
  isSmsConfigured,
  sendSms,
} from '../services/textflow.js';

const router = Router();

const PARENT_AUDIENCES = ['parents_all', 'parents_level', 'parents_class'];


// Everything the "New announcement" window needs to know about each way of sending.
router.get('/channels', adminOnly, async (_req, res) => {
  const email = emailProviderInfo();
  const left = email.configured ? await emailQuotaLeft() : 0;

  const sms = {
    configured: isSmsConfigured(),
    senderId: config.sms.senderId,
    pricePerPage: config.sms.pricePerPage,
    balance: null,
    senderIds: [],
    error: '',
  };

  if (sms.configured) {
    try {
      const [account, balance] = await Promise.all([getAccount(), getBalance()]);

      sms.balance = balance.balance;
      sms.senderIds = account.senderIds;
    } catch (error) {
      sms.error = describeSmsError(error);
    }
  }

  res.json({
    email: { ...email, left: Number.isFinite(left) ? left : null },
    sms,
    // TextFlow plays a recording; its public API has no voice endpoint yet, so the
    // numbers and recording are prepared here and uploaded in the TextFlow dashboard.
    voice: { mode: 'manual', maxBytes: MAX_AUDIO_BYTES },
  });
});


// How many people would get the announcement, and by which channel.
router.get('/preview', adminOnly, async (req, res) => {
  const input = z.object({
    audience: z.enum(['staff', 'teachers', 'admins', ...PARENT_AUDIENCES]),
    level: z.string().optional(),
    classId: z.string().uuid().optional(),
  }).parse(req.query);

  if (input.audience === 'parents_level' && !input.level) {
    throw httpError(400, 'Choose a level.');
  }

  if (input.audience === 'parents_class' && !input.classId) {
    throw httpError(400, 'Choose a class.');
  }

  if (PARENT_AUDIENCES.includes(input.audience)) {
    const parents = await findParents(input);

    return res.json({
      kind: 'parents',
      people: parents.length,
      withEmail: parents.filter((parent) => parent.email).length,
      withPhone: parents.filter((parent) => parent.sms).length,
    });
  }

  const staff = await findStaff(input);

  res.json({ kind: 'staff', people: staff.length, withEmail: staff.filter((person) => person.email).length, withPhone: 0 });
});


// Send one test SMS (costs one page).
router.post('/sms-test', adminOnly, async (req, res) => {
  const { phone } = z.object({ phone: z.string().min(6) }).parse(req.body);
  const number = normalizePhone(phone);

  if (!number) {
    throw httpError(400, 'That is not a Nigerian mobile number. Use a number like 08031234567.');
  }

  if (!isSmsConfigured()) {
    throw httpError(409, 'SMS is not set up yet. Add TEXTFLOW_API_TOKEN to .env and restart the server.');
  }

  const school = await queryOne('select school_name from settings');

  try {
    const result = await sendSms({ recipients: [number], message: `Test message from ${school.school_name}. SMS is working.` });

    res.json({ sentTo: number, cost: result.cost, balance: result.balance });
  } catch (error) {
    throw httpError(502, describeSmsError(error));
  }
});


// ---------------------------------------------------------------
// Start sending an announcement on the channels chosen when it was written
// ---------------------------------------------------------------
async function loadAnnouncement(id) {
  const announcement = await queryOne(
    `select id, title, audience, level, class_id as "classId", sms_text as "smsText",
            email_requested as "emailRequested", sms_requested as "smsRequested",
            voice_requested as "voiceRequested"
       from announcements
      where id = $1`,
    [id]
  );

  if (!announcement) {
    throw httpError(404, 'Announcement not found.');
  }

  return announcement;
}

router.post('/:id/send', adminOnly, async (req, res) => {
  const announcement = await loadAnnouncement(req.params.id);
  const result = {};

  if (announcement.emailRequested) {
    if (!isEmailConfigured()) {
      throw httpError(409, 'Email is not set up yet. Fill in the email settings in .env and restart the server.');
    }

    result.email = await queueAnnouncementEmails(announcement);
    startEmailJob(announcement.id);
  }

  if (announcement.smsRequested) {
    if (!isSmsConfigured()) {
      throw httpError(409, 'SMS is not set up yet. Add TEXTFLOW_API_TOKEN to .env and restart the server.');
    }

    result.sms = await queueAnnouncementSms(announcement);
    startSmsJob(announcement.id);
  }

  if (announcement.voiceRequested) {
    const audio = await queryOne('select 1 from announcement_audio where announcement_id = $1', [announcement.id]);

    if (!audio) {
      throw httpError(409, 'Add the voice recording first.');
    }

    result.voice = (await findParents(announcement)).filter((parent) => parent.sms).length;
  }

  await logActivity(
    req.user,
    'Announcement sent',
    `${announcement.title}: ${Object.entries(result).map(([channel, count]) => `${channel} ${count}`).join(', ') || 'in-app only'}`
  );

  res.json(result);
});


// Send (or send again) the SMS messages that are waiting or failed.
router.post('/:id/sms', adminOnly, async (req, res) => {
  const announcement = await loadAnnouncement(req.params.id);

  if (!PARENT_AUDIENCES.includes(announcement.audience)) {
    throw httpError(400, 'SMS is only sent to parents.');
  }

  if (!announcement.smsText) {
    throw httpError(409, 'This announcement has no SMS text.');
  }

  if (!isSmsConfigured()) {
    throw httpError(409, 'SMS is not set up yet. Add TEXTFLOW_API_TOKEN to .env and restart the server.');
  }

  if (isRunning('sms', announcement.id)) {
    return res.status(202).json({ running: true });
  }

  await query('update announcements set sms_requested = true where id = $1', [announcement.id]);

  const queued = await queueAnnouncementSms(announcement);
  const batch = Number.isInteger(Number(req.body?.batch)) ? Number(req.body.batch) : null;

  startSmsJob(announcement.id, { onlyBatch: batch });

  await logActivity(req.user, 'SMS sending started', announcement.title);

  res.status(202).json({ queued });
});


// What TextFlow says about each SMS batch that was sent.
router.get('/:id/sms-status', adminOnly, async (req, res) => {
  const { rows } = await query(
    `select provider_ref as ref, count(*)::int as phones, coalesce(sum(cost), 0)::float as cost
       from announcement_sms
      where announcement_id = $1 and provider_ref <> ''
      group by provider_ref
      order by provider_ref
      limit 20`,
    [req.params.id]
  );

  const batches = [];

  for (const row of rows) {
    try {
      batches.push({ ...row, status: (await getBatchStatus(row.ref)).status });
    } catch (error) {
      batches.push({ ...row, status: 'unknown', error: describeSmsError(error) });
    }
  }

  res.json({ batches });
});


// ---------------------------------------------------------------
// Voice calls: the recording and the list of numbers
// ---------------------------------------------------------------
router.post(
  '/:id/audio',
  adminOnly,
  express.raw({ type: AUDIO_TYPES, limit: MAX_AUDIO_BYTES + 1024 }),
  async (req, res) => {
    const announcement = await loadAnnouncement(req.params.id);

    if (!announcement.voiceRequested) {
      throw httpError(409, 'This announcement was not set up for voice calls.');
    }

    const file = Buffer.isBuffer(req.body) ? req.body : null;

    if (!file || file.length === 0) {
      throw httpError(400, 'Choose an MP3 or WAV recording.');
    }

    const type = detectAudioType(file);

    if (!type) {
      throw httpError(400, 'That file is not an MP3 or WAV recording.');
    }

    const name = Array.isArray(req.query.name) ? req.query.name[0] : req.query.name;

    await query(
      `insert into announcement_audio (announcement_id, filename, content_type, size, data)
       values ($1, $2, $3, $4, $5)
       on conflict (announcement_id)
       do update set filename = excluded.filename, content_type = excluded.content_type,
                     size = excluded.size, data = excluded.data, created_at = now()`,
      [announcement.id, cleanAudioName(name, type), type, file.length, file]
    );

    res.status(201).json({ filename: cleanAudioName(name, type), size: file.length });
  }
);


router.get('/:id/audio', adminOnly, async (req, res) => {
  const audio = await queryOne(
    'select filename, content_type as "contentType", data from announcement_audio where announcement_id = $1',
    [req.params.id]
  );

  if (!audio) {
    throw httpError(404, 'There is no recording for this announcement.');
  }

  res.setHeader('Content-Type', audio.contentType);
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(audio.filename)}`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(audio.data);
});


// The numbers to call, ready to upload to TextFlow. ?format=txt gives one number per line.
router.get('/:id/voice-numbers', adminOnly, async (req, res) => {
  const announcement = await loadAnnouncement(req.params.id);
  const parents = (await findParents(announcement)).filter((parent) => parent.sms);

  if (req.query.format === 'txt') {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="voice-numbers.txt"');

    return res.send(`${parents.map((parent) => parent.sms).join('\n')}\n`);
  }

  const csv = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;

  const lines = [
    'phone,guardian,students',
    ...parents.map((parent) => [parent.sms, csv(parent.guardianName), csv(parent.students.join('; '))].join(',')),
  ];

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="voice-numbers.csv"');
  res.send(`\uFEFF${lines.join('\n')}\n`);
});


// The administrator records that the calls were started in TextFlow.
router.post('/:id/voice-sent', adminOnly, async (req, res) => {
  const { sent } = z.object({ sent: z.boolean() }).parse(req.body);

  const updated = await queryOne(
    'update announcements set voice_sent_at = case when $2::boolean then now() else null end where id = $1 returning title',
    [req.params.id, sent]
  );

  if (!updated) {
    throw httpError(404, 'Announcement not found.');
  }

  await logActivity(req.user, sent ? 'Voice calls marked as sent' : 'Voice calls unmarked', updated.title);

  res.json({ ok: true });
});


export default router;
