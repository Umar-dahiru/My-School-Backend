const BRAND = '#123b73';
const ACCENT = '#2563eb';
const MUTED = '#64748b';

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

function emailShell({ preheader, title, intro, body, footer }) {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(preheader)}</div>
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#f1f5f9;padding:32px 12px;">
    <tr><td align="center">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" style="width:100%;max-width:600px;background:#ffffff;border:1px solid #e2e8f0;border-radius:18px;overflow:hidden;">
        <tr><td style="background:${BRAND};padding:26px 32px;">
          <div style="font-size:12px;font-weight:700;letter-spacing:2px;color:#bfdbfe;">NEXTECH SMS</div>
          <div style="margin-top:6px;font-size:20px;line-height:28px;font-weight:700;color:#ffffff;">Parent Portal</div>
        </td></tr>
        <tr><td style="padding:34px 32px 28px;">
          <h1 style="margin:0 0 12px;font-size:25px;line-height:32px;color:#0f172a;">${escapeHtml(title)}</h1>
          <p style="margin:0 0 24px;font-size:15px;line-height:25px;color:${MUTED};">${escapeHtml(intro)}</p>
          ${body}
          <p style="margin:28px 0 0;font-size:14px;line-height:23px;color:#475569;">${escapeHtml(footer)}</p>
        </td></tr>
        <tr><td style="border-top:1px solid #e2e8f0;padding:20px 32px;background:#f8fafc;">
          <p style="margin:0;font-size:12px;line-height:20px;color:#94a3b8;">© ${new Date().getFullYear()} Nextech SMS · Secure school communication</p>
          <p style="margin:5px 0 0;font-size:12px;line-height:20px;color:#94a3b8;">This is an automated message. Please do not reply to this email.</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

export function buildParentVerificationEmail({ code, expiresMinutes = 15 }) {
  const safeCode = escapeHtml(code);
  const subject = 'Your Nextech SMS Parent Portal verification code';
  const text = [
    'Welcome to the Nextech SMS Parent Portal.',
    '',
    'Your email verification code is: ' + code,
    '',
    'Enter this six-digit code in the Parent Portal to verify your email address.',
    'This code expires in ' + expiresMinutes + ' minutes and can only be used once.',
    '',
    'If you did not create this account, you can ignore this email.',
  ].join('\n');
  const body = `<div style="margin:0 0 22px;padding:22px 18px;text-align:center;background:#eff6ff;border:1px solid #dbeafe;border-radius:14px;">
    <div style="font-size:11px;font-weight:700;letter-spacing:1.5px;color:#1d4ed8;">YOUR VERIFICATION CODE</div>
    <div style="margin-top:10px;font-size:34px;line-height:42px;font-weight:700;letter-spacing:10px;color:${BRAND};">${safeCode}</div>
  </div>
  <p style="margin:0;font-size:14px;line-height:23px;color:#475569;">Enter this six-digit code in the Parent Portal to confirm that this email address belongs to you.</p>
  <div style="margin-top:18px;padding:14px 16px;border-left:3px solid ${ACCENT};background:#f8fafc;font-size:13px;line-height:21px;color:#475569;">For your security, the code expires in <strong>${expiresMinutes} minutes</strong> and can only be used once. Never share it with anyone.</div>`;
  const html = emailShell({
    preheader: 'Your Parent Portal verification code is ready.',
    title: 'Verify your email address',
    intro: 'Welcome to Nextech SMS. One quick step will finish setting up your Parent Portal account.',
    body,
    footer: 'If you did not create this account, you can safely ignore this message. No account access will be granted without email verification.',
  });
  return { subject, text, html };
}

export function buildParentPasswordResetEmail({ resetUrl, expiresMinutes = 30 }) {
  const safeUrl = escapeHtml(resetUrl);
  const subject = 'Reset your Nextech SMS Parent Portal password';
  const text = [
    'A password reset was requested for your Nextech SMS Parent Portal account.',
    '',
    'Use this secure, one-time link to choose a new password:',
    resetUrl,
    '',
    'The link expires in ' + expiresMinutes + ' minutes and can only be used once.',
    'If you did not request this change, ignore this email. Your password will remain unchanged.',
  ].join('\n');
  const body = `<div style="margin:0 0 22px;text-align:center;">
    <a href="${safeUrl}" style="display:inline-block;padding:14px 26px;border-radius:10px;background:${ACCENT};color:#ffffff;text-decoration:none;font-size:15px;font-weight:700;">Reset my password</a>
  </div>
  <div style="padding:14px 16px;border:1px solid #e2e8f0;border-radius:12px;background:#f8fafc;font-size:13px;line-height:21px;color:#475569;">
    This secure link expires in <strong>${expiresMinutes} minutes</strong> and can only be used once. If the button does not work, copy and paste this address into your browser:<br>
    <a href="${safeUrl}" style="color:#1d4ed8;word-break:break-all;">${safeUrl}</a>
  </div>`;
  const html = emailShell({
    preheader: 'A secure password reset link was requested for your Parent Portal account.',
    title: 'Reset your password',
    intro: 'We received a request to reset the password for your Nextech SMS Parent Portal account.',
    body,
    footer: 'If you did not request a password reset, ignore this message. Your current password will remain unchanged. For your protection, never forward this link or share it with anyone.',
  });
  return { subject, text, html };
}
