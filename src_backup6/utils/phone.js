/**
 * Nigerian mobile numbers.
 *
 * Parents write numbers in many ways: 0803 123 4567, +234 803 123 4567, 2348031234567,
 * 8031234567. All of them become the local form 08031234567, which is what TextFlow expects.
 * A field may hold two numbers ("0803..., 0813..."): the first valid one is used.
 */
export function normalizePhone(raw) {
  let digits = String(raw ?? '').replace(/[^\d+]/g, '').replace(/^\+/, '');

  if (digits.startsWith('00234')) digits = digits.slice(2);
  if (digits.startsWith('234') && digits.length === 13) digits = `0${digits.slice(3)}`;
  if (digits.length === 10 && /^[789]/.test(digits)) digits = `0${digits}`;

  return /^0[789]\d{9}$/.test(digits) ? digits : null;
}


/** The first valid number found in a text such as "0803 111 2222 / 0813 333 4444". */
export function firstPhone(raw) {
  const pieces = String(raw ?? '').split(/[,/;|\n]| or | and /i);

  for (const piece of pieces) {
    const number = normalizePhone(piece);

    if (number) return number;
  }

  return normalizePhone(raw);
}


/** International form used for WhatsApp links: 2348031234567 */
export function toInternational(raw) {
  const local = firstPhone(raw);

  return local ? `234${local.slice(1)}` : null;
}
