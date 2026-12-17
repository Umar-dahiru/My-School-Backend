import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, currentTenantId } from '../db.js';
import { adminOnly } from '../middleware/auth.js';
import { requireFeature as defaultRequireFeature } from '../utils/featureAccess.js';
import { FEATURE_KEYS } from '../utils/featureKeys.js';
import { httpError } from '../middleware/errors.js';
import { config } from '../config.js';
import { logActivity } from '../utils/activity.js';
import { getPagination } from '../utils/filters.js';
import { normalizePhone, parsePhoneList } from '../utils/phone.js';
import { smsCost, smsInfo, MAX_SMS_CHARS } from '../utils/smsText.js';
import { findParents } from '../services/recipients.js';
import { queueSms, queueSmsNumbers } from '../services/queues.js';
import { isRunning, startSmsJob } from '../services/channelJobs.js';
import {
  FUND_URL,
  PRICE_TIERS,
  PRICING_URL,
  describeSmsError,
  getAccount,
  getBalance,
  getBatchStatus,
  getSenderIds,
  isSmsConfigured,
  sendSms,
} from '../services/textflow.js';

export function createSmsRouter(dependencies = {}) {
  const { requireFeature = defaultRequireFeature } = dependencies;
  const router = Router();

function currentSchoolId() {
  const schoolId = currentTenantId();
  if (!schoolId) throw httpError(401, 'School context is required.');
  return schoolId;
}

router.use(adminOnly);
router.use(requireFeature(FEATURE_KEYS.SMS_MESSAGING));


const nairaText = (amount) => {
  const value = Number(amount);

  return `\u20A6${value.toLocaleString('en-NG', { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 })}`;
};


// ---------------------------------------------------------------
// Everything TextFlow tells us about the account (wallet, profile, sender names)
// ---------------------------------------------------------------
router.get('/account', async (_req, res) => {
  const base = {
    configured: isSmsConfigured(),
    senderInUse: config.sms.senderId,
    pricing: {
      pricePerPage: config.sms.pricePerPage,
      tiers: PRICE_TIERS,
      pricingUrl: PRICING_URL,
      fundUrl: FUND_URL,
      charactersPerPage: 160,
      unicodeCharactersPerPage: 70,
    },
    rateLimitPerMinute: 60,
    fetchedAt: new Date().toISOString(),
  };

  if (!base.configured) {
    return res.json({ ...base, tokenValid: null, balance: null, account: null, senderIds: [], errors: {} });
  }

  const [account, balance, senders] = await Promise.allSettled([getAccount(), getBalance(), getSenderIds()]);
  const errors = {};

  const value = (result, key) => {
    if (result.status === 'fulfilled') return result.value;

    errors[key] = describeSmsError(result.reason);

    return null;
  };

  const accountInfo = value(account, 'account');
  const balanceInfo = value(balance, 'balance');
  const senderList = value(senders, 'senderIds');

  // /user also lists the sender names; use it when /sender-ids is not available.
  const senderIds = senderList
    || (accountInfo ? accountInfo.senderIds.map((name) => ({ name, status: 'active', isDefault: name === 'Textflow' })) : []);

  res.json({
    ...base,
    tokenValid: accountInfo ? true : (account.reason?.status === 401 ? false : null),
    account: accountInfo ? { name: accountInfo.name, email: accountInfo.email } : null,
    balance: balanceInfo ? { currency: balanceInfo.currency, amount: balanceInfo.balance } : null,
    senderIds,
    senderApproved: senderIds.some((sender) => sender.name.toLowerCase() === config.sms.senderId.toLowerCase()),
    errors,
  });
});


// ---------------------------------------------------------------
// What this school has sent (from our own records)
// ---------------------------------------------------------------
router.get('/stats', async (_req, res) => {
  const month = await queryOne(
    `select count(*) filter (where status = 'sent')::int   as sent,
            count(*) filter (where status = 'failed')::int as failed,
            count(*) filter (where status = 'pending')::int as pending,
            coalesce(sum(cost) filter (where status = 'sent'), 0)::float as cost
       from announcement_sms
      where school_id = $1 and created_at >= date_trunc('month', now())`,
    [currentSchoolId()]
  );

  const all = await queryOne(
    `select count(*) filter (where status = 'sent')::int as sent,
            coalesce(sum(cost) filter (where status = 'sent'), 0)::float as cost
       from announcement_sms
      where school_id = $1`,
    [currentSchoolId()]
  );

  res.json({ month, all });
});


router.get('/history', async (req, res) => {
  const { page, limit, offset } = getPagination(req, 50);

  const count = await queryOne(
    'select count(distinct announcement_id)::int as total from announcement_sms where school_id = $1',
    [currentSchoolId()]
  );

  const { rows } = await query(
    `select a.id,
            a.kind,
            a.title,
            a.sms_text as message,
            a.created_by_name as "createdByName",
            a.created_at as "createdAt",
            count(s.id)::int                                    as total,
            count(s.id) filter (where s.status = 'sent')::int   as sent,
            count(s.id) filter (where s.status = 'failed')::int as failed,
            count(s.id) filter (where s.status = 'pending')::int as pending,
            coalesce(sum(s.cost), 0)::float                     as cost,
            a.sms_note as note
       from announcements a
       join announcement_sms s on s.school_id = a.school_id and s.announcement_id = a.id
      where a.school_id = $1
      group by a.id
      order by a.created_at desc
      limit $2 offset $3`,
    [currentSchoolId(), limit, offset]
  );

  res.json({ data: rows, total: count.total, page, limit });
});


// One message: who it went to and how each number is doing.
router.get('/messages/:id', async (req, res) => {
  const message = await queryOne(
    `select id, kind, title, sms_text as message, created_by_name as "createdByName",
            created_at as "createdAt", sms_note as note
       from announcements
      where school_id = $1 and id = $2 and sms_requested`,
    [currentSchoolId(), req.params.id]
  );

  if (!message) {
    throw httpError(404, 'Message not found.');
  }

  const { rows } = await query(
    `select phone, guardian_name as name, batch, status, error, cost::float as cost, sent_at as "sentAt"
       from announcement_sms
      where school_id = $1 and announcement_id = $2
      order by batch, guardian_name, phone`,
    [currentSchoolId(), message.id]
  );

  res.json({ message, recipients: rows, running: isRunning('sms', message.id) });
});


// Send (or send again) what is waiting or failed. Body: { batch? }
router.post('/messages/:id/retry', async (req, res) => {
  const message = await queryOne('select id, title, sms_text from announcements where school_id = $1 and id = $2 and sms_requested', [currentSchoolId(), req.params.id]);

  if (!message || !message.sms_text) {
    throw httpError(404, 'Message not found.');
  }

  if (!isSmsConfigured()) {
    throw httpError(409, 'SMS is not set up yet. Add TEXTFLOW_API_TOKEN to .env and restart the server.');
  }

  if (isRunning('sms', message.id)) {
    return res.status(202).json({ running: true });
  }

  const batch = Number.isInteger(Number(req.body?.batch)) ? Number(req.body.batch) : null;

  startSmsJob(message.id, { onlyBatch: batch });

  await logActivity(req.user, 'SMS sending started', message.title);

  res.status(202).json({ started: true });
});


router.get('/messages/:id/status', async (req, res) => {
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
      const status = await getBatchStatus(row.ref);

      batches.push({ ...row, status: status.status });
    } catch (error) {
      batches.push({ ...row, status: 'unknown', error: describeSmsError(error) });
    }
  }

  res.json({ batches });
});


// ---------------------------------------------------------------
// Send an SMS from the SMS page (to parents, or to numbers typed in)
// ---------------------------------------------------------------
const sendSchema = z
  .object({
    target: z.enum(['parents_all', 'parents_level', 'parents_class', 'numbers']),
    level: z.string().trim().min(1).max(60).optional(),
    classId: z.string().uuid().optional(),
    numbers: z.string().max(20000).optional(),
    message: z.string().trim().min(1, 'Write the message.').max(MAX_SMS_CHARS, `The message is too long (${MAX_SMS_CHARS} characters at most).`),
  })
  .superRefine((value, context) => {
    if (value.target === 'parents_level' && !value.level) {
      context.addIssue({ code: 'custom', path: ['level'], message: 'Choose a level.' });
    }

    if (value.target === 'parents_class' && !value.classId) {
      context.addIssue({ code: 'custom', path: ['classId'], message: 'Choose a class.' });
    }

    if (value.target === 'numbers' && !value.numbers?.trim()) {
      context.addIssue({ code: 'custom', path: ['numbers'], message: 'Type or paste at least one phone number.' });
    }
  });


// Check who would get it and what it would cost, without sending.
async function planSend(input) {
  if (input.target === 'parents_level') {
    const section = await queryOne(
      "select 1 from school_sections where school_id = $1 and name = $2 and status = 'active'",
      [currentSchoolId(), input.level]
    );
    if (!section) throw httpError(400, 'Choose an active section configured in Class management.');
  }

  if (input.target === 'numbers') {
    const { valid, invalid } = parsePhoneList(input.numbers);

    return { numbers: valid, invalid, parents: null, count: valid.length, label: `${valid.length} number(s)` };
  }

  const parents = (await findParents({ audience: input.target, level: input.level, classId: input.classId }))
    .filter((parent) => parent.sms);

  const label = input.target === 'parents_all' ? 'all parents'
    : input.target === 'parents_level' ? `parents of ${input.level}`
    : 'parents of one class';

  return { numbers: null, invalid: [], parents, count: parents.length, label };
}


router.post('/estimate', async (req, res) => {
  const input = sendSchema.parse(req.body);
  const plan = await planSend(input);
  const info = smsInfo(input.message);

  res.json({
    recipients: plan.count,
    invalid: plan.invalid,
    pages: info.pages,
    unicode: info.unicode,
    cost: smsCost(info.pages, plan.count, config.sms.pricePerPage),
  });
});


router.post('/send', async (req, res) => {
  const input = sendSchema.parse(req.body);

  if (!isSmsConfigured()) {
    throw httpError(409, 'SMS is not set up yet. Add TEXTFLOW_API_TOKEN to .env and restart the server.');
  }

  const plan = await planSend(input);

  if (plan.count === 0) {
    throw httpError(400, plan.invalid.length
      ? `None of those are valid Nigerian mobile numbers (for example 08031234567): ${plan.invalid.slice(0, 3).join(', ')}`
      : 'Nobody in that group has a valid mobile number.');
  }

  const info = smsInfo(input.message);
  const estimate = smsCost(info.pages, plan.count, config.sms.pricePerPage);

  // Stop early, with a clear message, when the wallet cannot pay for it.
  try {
    const { balance } = await getBalance();

    if (balance < estimate) {
      throw httpError(409, `Your wallet has ${nairaText(balance)} but this needs about ${nairaText(estimate)}. Fund the wallet, then send again.`);
    }
  } catch (error) {
    if (error.status === 409) throw error;
    // If TextFlow cannot be reached the send itself will say so.
  }

  const excerpt = input.message.replace(/\s+/g, ' ').slice(0, 60);

  // A message from this page is stored like an announcement, but flagged so it never shows
  // on the Announcements page. (The audience column needs a value; it is not used for these.)
  const created = await queryOne(
    `insert into announcements
            (school_id, title, body, body_format, audience, level, class_id, kind,
             created_by, created_by_name, sms_requested, sms_text)
     values ($1, $2, $3, 'text', 'parents_all', null, null, 'sms', $4, $5, true, $3)
     returning id`,
    [currentSchoolId(), `SMS to ${plan.label}: ${excerpt}`, input.message, req.user.id, req.user.name]
  );

  const queued = plan.numbers
    ? await queueSmsNumbers(created.id, plan.numbers)
    : await queueSms(created.id, plan.parents);

  startSmsJob(created.id);

  await logActivity(req.user, 'SMS sent', `To ${plan.label} (${queued}): ${excerpt}`);

  res.status(201).json({ id: created.id, queued, invalid: plan.invalid, pages: info.pages, estimate });
});


// Send one test SMS (costs one page).
router.post('/test', async (req, res) => {
  const { phone } = z.object({ phone: z.string().min(6) }).parse(req.body);
  const number = normalizePhone(phone);

  if (!number) {
    throw httpError(400, 'That is not a Nigerian mobile number. Use a number like 08031234567.');
  }

  if (!isSmsConfigured()) {
    throw httpError(409, 'SMS is not set up yet. Add TEXTFLOW_API_TOKEN to .env and restart the server.');
  }

  const school = await queryOne('select school_name from settings where school_id = $1', [currentSchoolId()]);

  try {
    const result = await sendSms({ recipients: [number], message: `Test message from ${school.school_name}. SMS is working.` });

    res.json({ sentTo: number, cost: result.cost, balance: result.balance });
  } catch (error) {
    throw httpError(502, describeSmsError(error));
  }
});


  return router;
}

export default createSmsRouter();
