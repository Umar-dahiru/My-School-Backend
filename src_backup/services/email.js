import { config } from '../config.js';

let transporter = null;


/** A problem reported by Brevo. `status` is the HTTP status, `detail` the raw answer. */
export class BrevoError extends Error {
  constructor(message, { status = 0, detail = '', network = false } = {}) {
    super(message);
    this.name = 'BrevoError';
    this.provider = 'brevo';
    this.status = status;
    this.detail = detail;
    this.network = network;
  }
}


/** True when the email settings in .env are filled in. */
export function isEmailConfigured() {
  const { provider, gmailUser, gmailAppPassword, brevoApiKey, from } = config.email;

  if (provider === 'brevo') {
    return Boolean(brevoApiKey && from);
  }

  return Boolean(gmailUser && gmailAppPassword);
}


/** What the compose window shows about email. */
export function emailProviderInfo() {
  return {
    provider: config.email.provider,
    configured: isEmailConfigured(),
    from: config.email.provider === 'brevo' ? config.email.from : config.email.gmailUser,
    dailyLimit: config.email.dailyLimit,
    blockSize: config.email.blockSize,
  };
}


// ---------------------------------------------------------------
// Brevo (web API, free plan: 300 emails a day, no domain needed)
// ---------------------------------------------------------------
async function brevoRequest(payload) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);

  try {
    const response = await fetch(config.email.brevoUrl, {
      method: 'POST',
      headers: {
        'api-key': config.email.brevoApiKey,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!response.ok) {
      const raw = await response.text();
      let message = raw.slice(0, 200);

      try { message = JSON.parse(raw).message || message; } catch { /* not JSON */ }

      throw new BrevoError(message || `Brevo answered with error ${response.status}`, { status: response.status, detail: raw.slice(0, 400) });
    }
  } catch (error) {
    if (error instanceof BrevoError) throw error;

    throw new BrevoError(
      error.name === 'AbortError' ? 'Brevo did not answer in time.' : `Cannot reach Brevo: ${error.message}`,
      { network: true }
    );
  } finally {
    clearTimeout(timer);
  }
}


async function sendWithBrevo({ senderName, subject, text, html, recipients, attachments }) {
  const files = attachments.filter((file) => !file.cid); // Brevo has no inline pictures
  const failures = [];
  let lastError = null;
  let delivered = 0;

  // One request holds at most 50 addresses (Brevo allows 99 when a file is attached).
  for (let start = 0; start < recipients.length; start += 50) {
    const group = recipients.slice(start, start + 50);

    try {
      await brevoRequest({
        sender: { name: senderName, email: config.email.from },
        to: [{ email: config.email.from }],
        bcc: group.map((email) => ({ email })),
        subject,
        textContent: text,
        htmlContent: html,
        ...(files.length > 0 && {
          attachment: files.map((file) => ({ name: file.filename, content: file.content.toString('base64') })),
        }),
      });

      delivered += group.length;
    } catch (error) {
      lastError = error;
      group.forEach((address) => failures.push({ address, error }));
    }
  }

  // Nothing at all went out: let the caller decide what kind of problem this is.
  if (delivered === 0 && lastError) throw lastError;

  return { rejected: [], failures: failures.map(({ address, error }) => ({ address, error: error.message })), partialError: lastError };
}


// ---------------------------------------------------------------
// Gmail (SMTP with an app password)
// ---------------------------------------------------------------
async function getGmailTransporter() {
  if (transporter) {
    return transporter;
  }

  let nodemailer;

  try {
    nodemailer = (await import('nodemailer')).default;
  } catch {
    throw new Error('The "nodemailer" package is not installed. Run: npm install nodemailer');
  }

  transporter = nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: { user: config.email.gmailUser, pass: config.email.gmailAppPassword },
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 90000, // attachments make the upload slower
  });

  return transporter;
}


/**
 * Send ONE email to a whole block of people. They are put in "bcc", so nobody can see
 * anyone else's address. Returns { rejected, failures } for addresses that did not go out.
 */
export async function sendBlock({ fromName, subject, text, html, recipients, attachments = [] }) {
  const senderName = String(fromName || 'School').replace(/["<>]/g, '');

  if (config.email.provider === 'brevo') {
    return sendWithBrevo({ senderName, subject, text, html, recipients, attachments });
  }

  const mailer = await getGmailTransporter();

  // After any failure the connection settings are built again next time.
  const info = await mailer.sendMail({
    from: `"${senderName}" <${config.email.gmailUser}>`,
    to: config.email.gmailUser,
    bcc: recipients,
    subject,
    text,
    html,
    attachments: attachments.map((file) => ({
      filename: file.filename,
      content: file.content,
      contentType: file.contentType,
      ...(file.cid && { cid: file.cid, contentDisposition: 'inline' }),
    })),
  }).catch((error) => {
    transporter = null;
    throw error;
  });

  return { rejected: info.rejected || [], failures: [] };
}
