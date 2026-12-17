/**
 * Convert a non-negative amount with at most two decimal places to integer
 * minor units (kobo/cents) without binary floating-point rounding.
 */
export function toMinorUnits(value) {
  let decimal;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) {
      throw new TypeError('A non-negative finite monetary amount is required.');
    }
    decimal = String(value);
  } else if (typeof value === 'string') {
    decimal = value.trim();
  } else {
    throw new TypeError('A non-negative monetary amount is required.');
  }

  if (!/^\d+(?:\.\d{1,2})?$/.test(decimal)) {
    throw new TypeError('Monetary amounts must have no more than two decimal places.');
  }

  const [whole, fraction = ''] = decimal.split('.');
  const minorUnits = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(minorUnits)) {
    throw new TypeError('Monetary amount exceeds the supported precision.');
  }
  return minorUnits;
}

export function amountsMatchToMinorUnit(left, right) {
  return toMinorUnits(left) === toMinorUnits(right);
}
