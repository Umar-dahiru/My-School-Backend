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
    socketTimeout: 20000,
  });

  return transporter;
}


/**
 * Send one email.
 *   to       - recipient address
 *   fromName - the school name shown as the sender
 */
export async function sendEmail({ to, fromName, subject, text, html }) {
  const senderName = String(fromName || 'School').replace(/["<>]/g, '');

  // Optional alternative: Brevo's web API (works on hosts that block SMTP).
  if (config.email.provider === 'brevo') {
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': config.email.brevoApiKey,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        sender: { name: senderName, email: config.email.from },
        to: [{ email: to }],
        subject,
        textContent: text,
        htmlContent: html,
      }),
    });

    if (!response.ok) {
      const detail = await response.text();

      throw new Error(`Brevo error ${response.status}: ${detail.slice(0, 200)}`);
    }

    return;
  }

  const mailer = await getGmailTransporter();

  await mailer.sendMail({
    from: `"${senderName}" <${config.email.gmailUser}>`,
    to,
    subject,
    text,
    html,
  });
}
