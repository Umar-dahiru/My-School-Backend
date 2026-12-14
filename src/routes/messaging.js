import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, currentTenantId } from '../db.js';
import { adminOnly } from '../middleware/auth.js';
import { hasActiveFeature, requireFeature } from '../utils/featureAccess.js';
import { FEATURE_KEYS } from '../utils/featureKeys.js';
import { httpError } from '../middleware/errors.js';
import { config } from '../config.js';
import { logActivity } from '../utils/activity.js';
import { smsInfo, smsCost, draftSms, MAX_SMS_CHARS } from '../utils/smsText.js';
import { emailProviderInfo, isEmailConfigured } from '../services/email.js';
import { emailQuotaLeft } from '../services/deliveryStores.js';
import { findParents, findStaff } from '../services/recipients.js';
import { queueAnnouncementEmails, queueAnnouncementSms, queueSms } from '../services/queues.js';
import { isRunning, plainMessage, startEmailJob, startSmsJob } from '../services/channelJobs.js';
import { describeSmsError, getBalance, getBatchStatus, isSmsConfigured } from '../services/textflow.js';

const router = Router();

function currentSchoolId() {
  const schoolId = currentTenantId();
  if (!schoolId) throw httpError(401, 'School context is required.');
  return schoolId;
}

const PARENT_AUDIENCES = ['parents_all', 'parents_level', 'parents_class'];

export function assertAnnouncementChannelsAvailable(announcement) {
  if (announcement.smsRequested) {
    throw httpError(410, 'SMS messaging is not available in the Nextech MVP.');
  }
}


// What the "New announcement" window needs to know about each way of sending.
// (The SMS wallet and account details are on the SMS page.)
router.get('/channels', adminOnly, async (_req, res) => {
  const email = emailProviderInfo();
  const left = email.configured ? await emailQuotaLeft() : 0;

  res.json({
    email: { ...email, left: Number.isFinite(left) ? left : null },
    sms: {
      configured: isSmsConfigured(),
      senderId: config.sms.senderId,
      pricePerPage: config.sms.pricePerPage,
    },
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


async function loadAnnouncement(id) {
  const announcement = await queryOne(
    `select id, title, body, body_format as "bodyFormat", audience, level, class_id as "classId",
            sms_text as "smsText", email_requested as "emailRequested", sms_requested as "smsRequested"
       from announcements
      where school_id = $1 and id = $2 and kind = 'announcement'`,
    [currentSchoolId(), id]
  );

  if (!announcement) {
    throw httpError(404, 'Announcement not found.');
  }

  return announcement;
}


// ---------------------------------------------------------------
// Start sending an announcement on the channels chosen when it was written
// ---------------------------------------------------------------
router.post('/:id/send', adminOnly, async (req, res) => {
  const announcement = await loadAnnouncement(req.params.id);
  assertAnnouncementChannelsAvailable(announcement);
  const result = {};

  if (announcement.emailRequested && !(await hasActiveFeature(FEATURE_KEYS.EMAIL_MESSAGING))) {
    throw httpError(403, 'Email messaging is not active for your school in the current term.');
  }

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

  await logActivity(
    req.user,
    'Announcement sent',
    `${announcement.title}: ${Object.entries(result).map(([channel, count]) => `${channel} ${count}`).join(', ') || 'in-app only'}`
  );

  res.json(result);
});


// Send (or send again) the SMS messages that are waiting or failed.
router.post('/:id/sms', adminOnly, requireFeature(FEATURE_KEYS.SMS_MESSAGING), async (req, res) => {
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

  await query('update announcements set sms_requested = true where school_id = $1 and id = $2', [currentSchoolId(), announcement.id]);

  const queued = await queueAnnouncementSms(announcement);
  const batch = Number.isInteger(Number(req.body?.batch)) ? Number(req.body.batch) : null;

  startSmsJob(announcement.id, { onlyBatch: batch });

  await logActivity(req.user, 'SMS sending started', announcement.title);

  res.status(202).json({ queued });
});


// ---------------------------------------------------------------
// When an email did not arrive: send the same message by SMS
// ---------------------------------------------------------------

/**
 * Parents who did not get the email: no email address on file, or the email failed.
 * People who already have an SMS (sent or waiting) are left out.
 */
async function emailProblems(announcement) {
  const parents = await findParents(announcement);

  const { rows: emails } = await query(
    'select email, status from announcement_deliveries where school_id = $1 and announcement_id = $2',
    [currentSchoolId(), announcement.id]
  );

  const { rows: texts } = await query(
    'select phone, status from announcement_sms where school_id = $1 and announcement_id = $2',
    [currentSchoolId(), announcement.id]
  );

  const emailStatus = new Map(emails.map((row) => [row.email, row.status]));
  const alreadyTexted = new Set(texts.filter((row) => row.status !== 'failed').map((row) => row.phone));

  const problem = parents.filter((parent) => !parent.email || emailStatus.get(parent.email) === 'failed');

  return {
    noEmail: problem.filter((parent) => !parent.email).length,
    failedEmail: problem.filter((parent) => parent.email).length,
    noPhone: problem.filter((parent) => !parent.sms).length,
    alreadyTexted: problem.filter((parent) => parent.sms && alreadyTexted.has(parent.sms)).length,
    targets: problem.filter((parent) => parent.sms && !alreadyTexted.has(parent.sms)),
  };
}


// The text that would be sent: the announcement's SMS text if it has one, else a draft.
const smsTextFor = (announcement) =>
  announcement.smsText || draftSms(announcement.title, plainMessage(announcement), 160);


// Who would be texted, with the text and what it would cost (nothing is sent).
router.get('/:id/sms-fallback', adminOnly, requireFeature(FEATURE_KEYS.SMS_MESSAGING), async (req, res) => {
  const announcement = await loadAnnouncement(req.params.id);

  if (!PARENT_AUDIENCES.includes(announcement.audience)) {
    throw httpError(400, 'SMS is only sent to parents.');
  }

  const problems = await emailProblems(announcement);
  const text = smsTextFor(announcement);
  const pages = smsInfo(text).pages;
  const estimate = smsCost(pages, problems.targets.length, config.sms.pricePerPage);

  let walletShort = null;

  if (isSmsConfigured() && problems.targets.length > 0) {
    try {
      walletShort = (await getBalance()).balance < estimate;
    } catch {
      walletShort = null; // could not check; the send will say if the wallet is too low
    }
  }

  res.json({
    configured: isSmsConfigured(),
    noEmail: problems.noEmail,
    failedEmail: problems.failedEmail,
    noPhone: problems.noPhone,
    alreadyTexted: problems.alreadyTexted,
    recipients: problems.targets.length,
    text,
    textLocked: Boolean(announcement.smsText), // an SMS was already written for this announcement
    pages,
    estimate,
    walletShort,
    pricePerPage: config.sms.pricePerPage,
    maxChars: MAX_SMS_CHARS,
  });
});


// Send it. Body: { text?, phone? }  (phone = just that one parent)
router.post('/:id/sms-fallback', adminOnly, requireFeature(FEATURE_KEYS.SMS_MESSAGING), async (req, res) => {
  const input = z.object({
    text: z.string().trim().max(MAX_SMS_CHARS).optional(),
    phone: z.string().optional(),
  }).parse(req.body || {});

  const announcement = await loadAnnouncement(req.params.id);

  if (!PARENT_AUDIENCES.includes(announcement.audience)) {
    throw httpError(400, 'SMS is only sent to parents.');
  }

  if (!isSmsConfigured()) {
    throw httpError(409, 'SMS is not set up yet. Add TEXTFLOW_API_TOKEN to .env and restart the server.');
  }

  const problems = await emailProblems(announcement);
  let targets = problems.targets;

  if (input.phone) {
    targets = targets.filter((parent) => parent.sms === input.phone);
  }

  if (targets.length === 0) {
    throw httpError(409, 'There is nobody to text. Everyone either got the email, already has an SMS, or has no valid mobile number.');
  }

  // The text is fixed once an SMS has been written for this announcement.
  const text = announcement.smsText || input.text || smsTextFor(announcement);

  if (!text.trim()) {
    throw httpError(400, 'Write the SMS text.');
  }

  const estimate = smsCost(smsInfo(text).pages, targets.length, config.sms.pricePerPage);

  try {
    const { balance } = await getBalance();

    if (balance < estimate) {
      throw httpError(409, 'Your SMS wallet is too low for this. Fund it on the SMS page, then try again.');
    }
  } catch (error) {
    if (error.status === 409) throw error;
    // If TextFlow cannot be reached the send itself will report the problem.
  }

  await query(
    'update announcements set sms_text = $3, sms_requested = true where school_id = $1 and id = $2',
    [currentSchoolId(), announcement.id, text]
  );

  // A parent whose earlier SMS failed gets another try.
  await query(
    `update announcement_sms set status = 'pending', error = ''
      where school_id = $1 and announcement_id = $2 and phone = any($3) and status = 'failed'`,
    [currentSchoolId(), announcement.id, targets.map((parent) => parent.sms)]
  );

  await queueSms(announcement.id, targets);

  const started = startSmsJob(announcement.id, { statuses: ['pending'] });

  await logActivity(
    req.user,
    'SMS sent to parents whose email failed',
    `${announcement.title}: ${targets.length} parent(s)`
  );

  res.status(202).json({ queued: targets.length, running: !started });
});


// What TextFlow says about each SMS batch that was sent.
router.get('/:id/sms-status', adminOnly, requireFeature(FEATURE_KEYS.SMS_MESSAGING), async (req, res) => {
  const { rows } = await query(
    `select provider_ref as ref, count(*)::int as phones, coalesce(sum(cost), 0)::float as cost
       from announcement_sms
      where school_id = $1 and announcement_id = $2 and provider_ref <> ''
      group by provider_ref
      order by provider_ref
      limit 20`,
    [currentSchoolId(), req.params.id]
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


export default router;
