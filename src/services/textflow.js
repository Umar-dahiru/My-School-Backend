import { config } from '../config.js';

/**
 * TextFlow (textflow.ng) bulk SMS, as described at https://textflow.ng/developers/api
 *
 *   GET  /user          check the token, list approved sender names
 *   GET  /balance       wallet balance in naira
 *   POST /sms/send      { sender_id, recipients: "0803...,0813...", message }  ->  202
 *   GET  /sms/status    ?batch_id=...   (status of one batch)
 *
 * Limits: 60 requests a minute. Prices are per page of 160 characters.
 */
export class TextflowError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'TextflowError';
    this.status = details.status ?? 0;
    this.timeout = Boolean(details.timeout);
    this.network = Boolean(details.network);
  }
}


export function isSmsConfigured() {
  return Boolean(config.sms.token);
}


async function call(path, { method = 'GET', body = null, timeoutMs = 20000 } = {}) {
  if (!config.sms.token) {
    throw new TextflowError('SMS is not set up yet. Add TEXTFLOW_API_TOKEN to .env and restart the server.', { status: 0 });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${config.sms.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${config.sms.token}`,
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok || (data.status && data.status !== 'success')) {
      throw new TextflowError(data.message || `TextFlow answered with error ${response.status}.`, { status: response.status || 502 });
    }

    return data;
  } catch (error) {
    if (error instanceof TextflowError) throw error;

    if (error.name === 'AbortError') {
      throw new TextflowError('TextFlow did not answer in time.', { timeout: true });
    }

    throw new TextflowError(`Cannot reach TextFlow: ${error.message}`, { network: true });
  } finally {
    clearTimeout(timer);
  }
}


/** Is the token valid? Which sender names are approved? */
export async function getAccount() {
  const data = await call('/user');

  return { name: data.developer || '', email: data.email || '', senderIds: data.approved_sender_ids || [] };
}


/** Every approved sender name with its status, and which one is the default. */
export async function getSenderIds() {
  const data = await call('/sender-ids');

  return (data.data || []).map((row) => ({
    name: row.sender_name,
    status: row.status || 'active',
    isDefault: Boolean(row.is_default),
  }));
}


export async function getBalance() {
  const data = await call('/balance');

  return { currency: data.data?.currency || 'NGN', balance: Number(data.data?.balance ?? 0) };
}


/**
 * Send one message to many numbers (local form 0803...). TextFlow queues it and
 * answers at once with a batch number and the cost.
 */
export async function sendSms({ recipients, message, senderId = config.sms.senderId }) {
  const data = await call('/sms/send', {
    method: 'POST',
    body: { sender_id: senderId, recipients: recipients.join(','), message },
  });

  return {
    ref: String(data.data?.batch_id ?? ''),
    cost: Number(data.data?.total_cost ?? 0),
    balance: data.data?.balance_remaining == null ? null : Number(data.data.balance_remaining),
    recipients: data.data?.total_recipients ?? recipients.length,
  };
}


export async function getBatchStatus(batchId) {
  const data = await call(`/sms/status?batch_id=${encodeURIComponent(batchId)}`);

  return { status: data.data?.status || 'unknown', recipients: data.data?.total_recipients ?? null };
}


/** An error as a sentence an administrator can act on. */
export function describeSmsError(error) {
  if (error.timeout) return 'TextFlow did not answer in time. Try again in a minute.';
  if (error.network) return `The server cannot reach TextFlow (${error.message}). Check the internet connection.`;

  switch (error.status) {
    case 401:
      return 'TextFlow refused the API token. Check TEXTFLOW_API_TOKEN in .env (create a new token in the TextFlow dashboard if needed).';
    case 402:
      return 'Your TextFlow wallet does not have enough money. Fund it at textflow.ng, then press Retry.';
    case 422:
      return /sender/i.test(error.message)
        ? `The sender name "${config.sms.senderId}" is not approved on TextFlow. Use "Textflow" or get your name approved, then set TEXTFLOW_SENDER_ID. (${error.message})`.slice(0, 320)
        : `TextFlow did not accept the request: ${error.message}`.slice(0, 320);
    case 429:
      return 'TextFlow allows 60 requests a minute. Wait a minute, then press Retry.';
    default:
      return String(error.message || 'Unknown SMS error').slice(0, 300);
  }
}

/** The account itself is the problem (token, wallet, sender name): stop sending. */
export const isFatalSmsError = (error) =>
  error.status === 401 || error.status === 402 || (error.status === 422 && /sender/i.test(error.message));

/** A limit was reached: stop now and leave the rest waiting. */
export const isLimitSmsError = (error) => error.status === 429;


/** The public price list at https://textflow.ng/pricing (prices can change; check the page). */
export const PRICE_TIERS = [
  { from: 100, to: 499, price: 7.0 },
  { from: 500, to: 9999, price: 6.8 },
  { from: 10000, to: 99999, price: 6.6 },
  { from: 100000, to: 999999, price: 6.4 },
];

export const FUND_URL = 'https://textflow.ng/wallet';
export const PRICING_URL = 'https://textflow.ng/pricing';
