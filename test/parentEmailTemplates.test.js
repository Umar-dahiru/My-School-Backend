import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildParentVerificationEmail,
  buildParentPasswordResetEmail,
} from '../src/services/parentEmailTemplates.js';

test('parent verification email includes the six-digit code and expiry in HTML and text', () => {
  const email = buildParentVerificationEmail({ code: '482916', expiresMinutes: 15 });
  assert.match(email.subject, /verification code/i);
  assert.match(email.text, /482916/);
  assert.match(email.text, /15 minutes/);
  assert.match(email.html, /482916/);
  assert.match(email.html, /15 minutes/);
  assert.match(email.html, /NEXTECH SMS/);
  assert.match(email.html, /Parent Portal/);
});

test('parent password reset email includes a secure action link and expiry', () => {
  const resetUrl = 'https://nextechsms.vercel.app/parent/reset-password?token=abc123&source=email';
  const email = buildParentPasswordResetEmail({ resetUrl, expiresMinutes: 30 });
  assert.match(email.subject, /reset/i);
  assert.match(email.text, new RegExp(resetUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(email.text, /30 minutes/);
  assert.match(email.html, /Reset my password/);
  assert.match(email.html, /token=abc123&amp;source=email/);
  assert.match(email.html, /30 minutes/);
});

test('reset email escapes untrusted URL text in HTML attributes and content', () => {
  const resetUrl = 'https://example.test/reset?token="quoted"&next=<script>';
  const email = buildParentPasswordResetEmail({ resetUrl });
  assert.doesNotMatch(email.html, /href="https:\/\/example\.test\/reset\?token="quoted"/);
  assert.match(email.html, /&quot;quoted&quot;/);
  assert.match(email.html, /&lt;script&gt;/);
});
