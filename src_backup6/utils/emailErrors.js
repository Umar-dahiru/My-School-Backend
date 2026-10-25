/**
 * Mail errors as short sentences a school administrator can act on, followed by the
 * original message in brackets. Pure functions (no config), so they are easy to test.
 */

function describeBrevoError(error) {
  const status = error.status || 0;
  const text = `${error.message || ''} ${error.detail || ''}`;

  let hint;

  if (error.network) {
    hint = 'The server cannot reach Brevo (api.brevo.com). Check the internet connection.';
  } else if (status === 401) {
    hint = 'Brevo refused the API key. Check BREVO_API_KEY in .env (it starts with "xkeysib-"), or create a new key in Brevo under SMTP & API.';
  } else if (/not (yet )?activated|account.*(suspended|blocked)|contact.*support/i.test(text)) {
    hint = 'Brevo has not activated sending for this account yet. Finish the account check in Brevo (or contact Brevo support), then press Retry.';
  } else if (/sender|from (address|email)|not valid|unauthor/i.test(text) && [400, 403].includes(status)) {
    hint = 'Brevo does not accept the sender address. In Brevo open Senders, domains & dedicated IPs, add EMAIL_FROM as a sender and click the link Brevo emails you.';
  } else if (status === 429 || /daily|limit|quota|credit/i.test(text)) {
    hint = 'The Brevo sending limit has been reached (300 emails a day on the free plan). The rest will be sent automatically later.';
  } else {
    return `Brevo error ${status || ''}: ${String(error.message || 'Unknown error')}`.trim().slice(0, 300);
  }

  return `${hint} (Brevo ${status || 'error'}: ${String(error.message || '').slice(0, 120)})`.slice(0, 340);
}


export function describeEmailError(error) {
  if (error?.provider === 'brevo') return describeBrevoError(error);

  const code = String(error?.code || '');
  const message = String(error?.message || 'Unknown error');
  const text = `${message} ${error?.response || ''}`;

  let hint = '';

  if (code === 'EAUTH' || error?.responseCode === 535 || /\b535\b|Username and Password not accepted|Invalid login/i.test(text)) {
    hint = 'Gmail refused the login. The app password or Gmail address is wrong, or the app password was removed. Make a new app password and restart the server.';
  } else if (/5\.4\.5|daily user sending|quota|rate limit|too many/i.test(text)) {
    hint = 'Gmail has reached its sending limit. The rest will be sent automatically later.';
  } else if (
    ['ETIMEDOUT', 'ECONNECTION', 'ESOCKET', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EDNS'].includes(code) ||
    /timed? ?out|ECONN|ENOTFOUND|getaddrinfo/i.test(text)
  ) {
    hint = 'The server cannot reach Gmail (smtp.gmail.com, port 465). Check the internet, or the host may block email ports. A web-based provider such as Brevo avoids this.';
  } else {
    return message.slice(0, 300);
  }

  return `${hint} (${code || 'error'}: ${message})`.slice(0, 300);
}


/** The login, key or sender is wrong: more attempts will fail too, so stop and explain. */
export function isFatalEmailError(error) {
  if (error?.provider === 'brevo') {
    const text = `${error.message || ''} ${error.detail || ''}`;

    if (error.status === 401) return true;
    if (/not (yet )?activated|suspended|blocked/i.test(text)) return true;

    return [400, 403].includes(error.status) && /sender|from (address|email)|not valid|unauthor/i.test(text) && !/limit|quota/i.test(text);
  }

  return error?.code === 'EAUTH' || error?.responseCode === 535 || /Username and Password not accepted|Invalid login/i.test(String(error?.message || ''));
}


/** A sending limit was reached: nothing is wrong, the rest simply has to wait. */
export function isLimitEmailError(error) {
  if (error?.provider === 'brevo') {
    return error.status === 429 || /daily|limit|quota|credit/i.test(`${error.message || ''} ${error.detail || ''}`);
  }

  return /5\.4\.5|daily user sending|quota|rate limit/i.test(`${error?.message || ''} ${error?.response || ''}`);
}
