/**
 * Convert a non-negative monetary amount to integer minor units (kobo/cents).
 * Database numeric values may arrive as strings; JSON request values may be numbers.
 */
export function toMinorUnits(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) {
    throw new TypeError('A non-negative finite monetary amount is required.');
  }
  return Math.round(amount * 100);
}

export function amountsMatchToMinorUnit(left, right) {
  return toMinorUnits(left) === toMinorUnits(right);
}
