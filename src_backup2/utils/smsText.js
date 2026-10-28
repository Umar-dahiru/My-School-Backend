/**
 * How many SMS pages a message uses, and what it costs.
 *
 * A page holds 160 characters (70 when the message has letters outside the normal
 * SMS alphabet, such as Arabic or emoji). Longer messages are split into pages of
 * 153 (or 67) characters. Each page is charged.
 *
 * This file is also used by the browser (js/sms.js is an identical copy).
 */
const BASIC = '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';
const EXTENDED = '^{}\\[~]|€\f';

export const MAX_SMS_CHARS = 480; // three pages of plain text

export function smsInfo(text) {
  const value = String(text ?? '');
  let units = 0;
  let unicode = false;

  for (const character of value) {
    if (BASIC.includes(character)) units += 1;
    else if (EXTENDED.includes(character)) units += 2;
    else { unicode = true; break; }
  }

  if (unicode) units = [...value].reduce((sum, character) => sum + (character.length > 1 ? 2 : 1), 0);

  const single = unicode ? 70 : 160;
  const multi = unicode ? 67 : 153;
  const pages = units === 0 ? 0 : units <= single ? 1 : Math.ceil(units / multi);

  return { units, pages, unicode, perPage: units <= single ? single : multi };
}


/** Estimated cost in naira. `pricePerPage` comes from the SMS provider's price list. */
export function smsCost(pages, recipients, pricePerPage) {
  return Math.round(pages * recipients * pricePerPage * 100) / 100;
}


/** A short SMS made from a title and the message text, cut at a word. */
export function draftSms(title, text, limit = 160) {
  const clean = `${title ? `${title}: ` : ''}${String(text ?? '').replace(/\s+/g, ' ').trim()}`.trim();

  if (clean.length <= limit) return clean;

  const cut = clean.slice(0, limit - 1);
  const space = cut.lastIndexOf(' ');

  return `${(space > limit * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}
