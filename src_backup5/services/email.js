import { config } from '../config.js';


let transporter = null;


/**
 * True when the email settings in .env are filled in.
 */
export function isEmailConfigured() {
  const { provider, gmailUser, gmailAppPassword, brevoApiKey, from } = config.email;

  if (provider === 'brevo') {
    return Boolean(brevoApiKey && from);
  }

  return Boolean(gmailUser && gmailAppPassword);
}


/**
 * Gmail sends through its SMTP server with an "app password"
 * (not your normal Gmail password).
 */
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
    auth: {
      user: config.email.gmailUser,
      pass: config.email.gmailAppPassword,
    },
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 90000, // attachments make the upload slower
  });

  return transporter;
}


/**
 * Send ONE email to a whole block of parents (up to 100 addresses).
 * Parents are put in "bcc", so they cannot see each other's addresses.
 * Returns { rejected } with the addresses the mail server refused.
 */
export async function sendBlock({ fromName, subject, text, html, recipients, attachments = [] }) {
  const senderName = String(fromName || 'School').replace(/["<>]/g, '');

  // Optional alternative: Brevo's web API (works on hosts that block SMTP).
  // Not tested yet. It sends to the school's own address with the parents in bcc.
  if (config.email.provider === 'brevo') {
    const rejected = [];

    for (let start = 0; start < recipients.length; start += 50) {
      const group = recipients.slice(start, start + 50);

      const response = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': config.email.brevoApiKey,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({
          sender: { name: senderName, email: config.email.from },
          to: [{ email: config.email.from }],
          bcc: group.map((email) => ({ email })),
          subject,
          textContent: text,
          htmlContent: html,
          ...(attachments.some((file) => !file.cid) && {
            // Brevo has no inline pictures, so only real attachments are sent
            attachment: attachments.filter((file) => !file.cid).map((file) => ({
              name: file.filename,
              content: file.content.toString('base64'),
            })),
          }),
        }),
      });

      if (!response.ok) {
        const detail = await response.text();

        throw new Error(`Brevo error ${response.status}: ${detail.slice(0, 200)}`);
      }
    }

    return { rejected };
  }

  const mailer = await getGmailTransporter();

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
  });

  return { rejected: info.rejected || [] };
}
