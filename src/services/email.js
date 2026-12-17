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

  if (process.env.CLOUDFLARE_WORKER === 'true') {
    return Boolean(gmailUser && config.email.gmailClientId && config.email.gmailClientSecret && config.email.gmailRefreshToken);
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

  return { accepted: delivered === recipients.length && failures.length === 0, acceptedCount: delivered, rejected: [], failures: failures.map(({ address, error }) => ({ address, error: error.message })), partialError: lastError };
}


// ---------------------------------------------------------------
// Gmail API (HTTPS) for Cloudflare Workers
// Gmail SMTP requires raw TCP sockets, so Workers use the Gmail REST API.
// ---------------------------------------------------------------
function bytesToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function utf8Base64(value) {
  return bytesToBase64(new TextEncoder().encode(String(value)));
}

function wrapBase64(value) {
  return value.match(/.{1,76}/g)?.join('\r\n') || '';
}

function encodeHeader(value) {
  return '=?UTF-8?B?' + utf8Base64(value) + '?=';
}

function asBytes(content) {
  if (content instanceof Uint8Array) return content;
  if (typeof content === 'string') return new TextEncoder().encode(content);
  if (content?.buffer instanceof ArrayBuffer) {
    return new Uint8Array(content.buffer, content.byteOffset || 0, content.byteLength);
  }
  return new TextEncoder().encode(String(content ?? ''));
}

function buildGmailRaw({ senderName, subject, text, html, recipients, attachments = [] }) {
  const boundary = (kind) => 'nextech_' + kind + '_' + crypto.randomUUID().replace(/-/g, '');
  const alternativeBoundary = boundary('alt');
  const relatedBoundary = boundary('related');
  const mixedBoundary = boundary('mixed');
  const inlineFiles = attachments.filter((file) => file.cid);
  const regularFiles = attachments.filter((file) => !file.cid);
  const lines = [
    'From: ' + encodeHeader(senderName) + ' <' + config.email.gmailUser + '>',
    'To: ' + config.email.gmailUser,
    ...(recipients.length ? ['Bcc: ' + recipients.join(', ')] : []),
    'Subject: ' + encodeHeader(subject),
    'MIME-Version: 1.0',
  ];

  const alternative = [
    '--' + alternativeBoundary,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrapBase64(utf8Base64(text || '')),
    '--' + alternativeBoundary,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrapBase64(utf8Base64(html || text || '')),
    '--' + alternativeBoundary + '--',
  ].join('\r\n');

  let body = alternative;
  let contentType = 'multipart/alternative; boundary="' + alternativeBoundary + '"';

  if (inlineFiles.length) {
    body = [
      '--' + relatedBoundary,
      'Content-Type: multipart/alternative; boundary="' + alternativeBoundary + '"',
      '',
      alternative,
      ...inlineFiles.flatMap((file) => [
        '--' + relatedBoundary,
        'Content-Type: ' + (file.contentType || 'application/octet-stream') + '; name="' + String(file.filename || 'inline-file').replace(/["\r\n]/g, '') + '"',
        'Content-Transfer-Encoding: base64',
        'Content-ID: <' + String(file.cid).replace(/[<>\r\n]/g, '') + '>',
        'Content-Disposition: inline',
        '',
        wrapBase64(bytesToBase64(asBytes(file.content))),
      ]),
      '--' + relatedBoundary + '--',
    ].join('\r\n');
    contentType = 'multipart/related; boundary="' + relatedBoundary + '"';
  }

  if (regularFiles.length) {
    body = [
      '--' + mixedBoundary,
      'Content-Type: ' + contentType,
      '',
      body,
      ...regularFiles.flatMap((file) => [
        '--' + mixedBoundary,
        'Content-Type: ' + (file.contentType || 'application/octet-stream') + '; name="' + String(file.filename || 'attachment').replace(/["\r\n]/g, '') + '"',
        'Content-Transfer-Encoding: base64',
        'Content-Disposition: attachment; filename="' + String(file.filename || 'attachment').replace(/["\r\n]/g, '') + '"',
        '',
        wrapBase64(bytesToBase64(asBytes(file.content))),
      ]),
      '--' + mixedBoundary + '--',
    ].join('\r\n');
    contentType = 'multipart/mixed; boundary="' + mixedBoundary + '"';
  }

  lines.push('Content-Type: ' + contentType, '', body);
  return bytesToBase64(new TextEncoder().encode(lines.join('\r\n')))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function getGmailAccessToken() {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: config.email.gmailClientId,
      client_secret: config.email.gmailClientSecret,
      refresh_token: config.email.gmailRefreshToken,
      grant_type: 'refresh_token',
    }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.access_token) {
    throw new Error('Gmail OAuth token refresh failed: ' + (payload.error_description || payload.error || response.status));
  }
  return payload.access_token;
}

async function sendWithGmailApi({ senderName, subject, text, html, recipients, attachments }) {
  const accessToken = await getGmailAccessToken();
  const raw = buildGmailRaw({ senderName, subject, text, html, recipients, attachments });
  const response = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + accessToken, 'content-type': 'application/json' },
    body: JSON.stringify({ raw }),
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error('Gmail message send failed (' + response.status + '): ' + detail.slice(0, 300));
  }
  return { rejected: [], failures: [] };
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

  if (process.env.CLOUDFLARE_WORKER === 'true') {
    return sendWithGmailApi({ senderName, subject, text, html, recipients, attachments });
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
