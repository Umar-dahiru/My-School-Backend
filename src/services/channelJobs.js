import { query, queryOne, runWithTenantContext, currentTenantId } from '../db.js';
import { config } from '../config.js';
import { isEmailConfigured, sendBlock } from './email.js';
import { buildAnnouncementEmail } from './emailTemplate.js';
import { emailQuotaLeft, emailStore, smsStore } from './deliveryStores.js';
import { runDelivery } from './deliveryEngine.js';
import { describeSmsError, isFatalSmsError, isLimitSmsError, isSmsConfigured, sendSms } from './textflow.js';
import { describeEmailError, isFatalEmailError, isLimitEmailError } from '../utils/emailErrors.js';
import { logoFromDataUrl } from '../utils/attachments.js';
import { htmlToText } from '../utils/richHtml.js';

const PAUSE_BETWEEN_EMAIL_BLOCKS_MS = 4000;   // gentle pace so Gmail does not block us
const PAUSE_BETWEEN_SMS_BLOCKS_MS = 1500;     // TextFlow allows 60 requests a minute

// Jobs that are running right now, so the same one is never started twice.
const running = new Set();
const key = (channel, schoolId, announcementId) => `${channel}:${schoolId}:${announcementId}`;

export const isRunning = (channel, announcementId) => {
  const schoolId = currentTenantId();
  return schoolId ? running.has(key(channel, schoolId, announcementId)) : false;
};


// ---------------------------------------------------------------
// The email (subject, text, html) and the logo in its header
// ---------------------------------------------------------------

/**
 * The logo reaches the email in one of two ways:
 *   - a public web address (PUBLIC_API_URL is set): works with every provider, Brevo included
 *   - an inline picture inside the email: Gmail only
 */
export function logoForEmail(school) {
  const logo = logoFromDataUrl(school.logo);

  if (!logo) return { options: {}, attachments: [] };

  if (config.publicUrl) {
    return { options: { logoUrl: `${config.publicUrl}/api/public/logo?schoolCode=${encodeURIComponent(school.school_code)}` }, attachments: [] };
  }

  if (config.email.provider === 'brevo') return { options: {}, attachments: [] };

  return { options: { withLogo: true }, attachments: [logo] };
}


export function buildEmailMessage(announcement, school, logoOptions = {}) {
  return buildAnnouncementEmail({
    title: announcement.title,
    body: announcement.body,
    bodyFormat: announcement.bodyFormat,
    schoolName: school.school_name,
    ...logoOptions,
  });
}


async function setNote(column, announcementId, note) {
  // column is one of two fixed names (never user input)
  const schoolId = currentTenantId();
  if (!schoolId) throw new Error('School context is required to update delivery status.');
  await query(`update announcements set ${column} = $3 where school_id = $1 and id = $2`, [schoolId, announcementId, note.slice(0, 400)]);
}


// ---------------------------------------------------------------
// Email job
// ---------------------------------------------------------------
async function schoolIsActive() {
  const schoolId = currentTenantId();
  if (!schoolId) throw new Error('School context is required for announcement delivery.');
  const school = await queryOne('select status from schools where id = $1', [schoolId]);
  return school?.status === 'active';
}

async function sendPendingEmails(announcementId, options) {
  if (!(await schoolIsActive())) return;
  const announcement = await queryOne(
    'select title, body, body_format as "bodyFormat" from announcements where school_id = $1 and id = $2',
    [currentTenantId(), announcementId]
  );

  if (!announcement) return;

  const school = await queryOne(
    `select s.school_name, s.logo, sc.school_code
       from settings s join schools sc on sc.id = s.school_id
      where s.school_id = $1`,
    [currentTenantId()]
  );
  const logo = logoForEmail(school);
  const message = buildEmailMessage(announcement, school, logo.options);

  const { rows: files } = await query(
    `select filename, content_type as "contentType", data as content
       from announcement_attachments
      where school_id = $1 and announcement_id = $2
      order by created_at`,
    [currentTenantId(), announcementId]
  );

  const attachments = [...logo.attachments, ...files];

  const summary = await runDelivery({
    store: emailStore(announcementId, options),
    quota: emailQuotaLeft,
    pauseMs: PAUSE_BETWEEN_EMAIL_BLOCKS_MS,
    isFatal: isFatalEmailError,
    isLimit: isLimitEmailError,
    describe: describeEmailError,
    send: async (items) => {
      const result = await sendBlock({
        fromName: school.school_name,
        ...message,
        attachments,
        recipients: items.map((item) => item.address),
      });

      // Part of a block may fail (Brevo sends in groups): explain it in words.
      const reason = result.partialError ? describeEmailError(result.partialError) : '';

      return { ...result, failures: (result.failures || []).map((failure) => ({ ...failure, error: reason || failure.error })) };
    },
  });

  await setNote('email_note', announcementId, summary.note);
}


// ---------------------------------------------------------------
// SMS job
// ---------------------------------------------------------------
async function sendPendingSms(announcementId, options) {
  if (!(await schoolIsActive())) return;
  const announcement = await queryOne('select sms_text from announcements where school_id = $1 and id = $2', [currentTenantId(), announcementId]);

  if (!announcement || !announcement.sms_text) return;

  const summary = await runDelivery({
    store: smsStore(announcementId, options),
    pauseMs: PAUSE_BETWEEN_SMS_BLOCKS_MS,
    isFatal: isFatalSmsError,
    isLimit: isLimitSmsError,
    describe: describeSmsError,
    send: (items) => sendSms({ recipients: items.map((item) => item.address), message: announcement.sms_text }),
  });

  await setNote('sms_note', announcementId, summary.note);
}


/**
 * Schedule work with an explicit copy of the current school context. The
 * tenant ID is captured before leaving the request/resumer and re-established
 * inside the asynchronous callback, rather than relying only on implicit
 * AsyncLocalStorage propagation through the scheduler.
 */
export function scheduleTenantJob(channel, announcementId, work) {
  const schoolId = currentTenantId();
  if (!schoolId) throw new Error('A school context is required to schedule a delivery job.');

  const id = key(channel, schoolId, announcementId);
  if (running.has(id)) return false;

  running.add(id);

  setImmediate(() => {
    Promise.resolve()
      .then(() => runWithTenantContext(schoolId, work))
      .catch((error) => console.error(`${channel} job failed:`, error))
      .finally(() => running.delete(id));
  });

  return true;
}


/** Send the waiting (and failed) emails in the background. Returns false if already running. */
export const startEmailJob = (announcementId, options = {}) =>
  scheduleTenantJob('email', announcementId, () => sendPendingEmails(announcementId, options));

/** Send the waiting (and failed) SMS messages in the background. */
export const startSmsJob = (announcementId, options = {}) =>
  scheduleTenantJob('sms', announcementId, () => sendPendingSms(announcementId, options));


// ---------------------------------------------------------------
// Continue automatically
// A daily limit or a busy provider leaves messages "pending". Every 30 minutes
// the server looks for them and carries on when sending is possible again.
// ---------------------------------------------------------------
export async function resumePending() {
  // The periodic scheduler has no request tenant context. Enumerate active
  // tenants from the global schools table, then process each tenant separately.
  const { rows: schools } = await query("select id from schools where status = 'active'");

  for (const school of schools) {
    await runWithTenantContext(school.id, async () => {
      if (isEmailConfigured() && (await emailQuotaLeft()) > 0) {
        const { rows } = await query(
          `select distinct d.announcement_id as id
             from announcement_deliveries d
             join announcements a on a.school_id = d.school_id and a.id = d.announcement_id
            where d.school_id = $1 and d.status = 'pending' and a.email_requested`,
          [school.id]
        );

        for (const { id } of rows) startEmailJob(id, { statuses: ['pending'] });
      }

      if (isSmsConfigured()) {
        const { rows } = await query(
          `select distinct s.announcement_id as id
             from announcement_sms s
             join announcements a on a.school_id = s.school_id and a.id = s.announcement_id
            where s.school_id = $1 and s.status = 'pending' and a.sms_requested`,
          [school.id]
        );

        for (const { id } of rows) startSmsJob(id, { statuses: ['pending'] });
      }
    });
  }
}


export function startResumer() {
  const run = () => resumePending().catch((error) => console.error('Could not resume waiting messages:', error.message));

  setTimeout(run, 60 * 1000).unref();
  setInterval(run, 30 * 60 * 1000).unref();
}


// ---------------------------------------------------------------
// Text of an announcement for people who read it on a phone (for example an SMS draft)
// ---------------------------------------------------------------
export function plainMessage(announcement) {
  return announcement.bodyFormat === 'html' ? htmlToText(announcement.body) : announcement.body;
}
