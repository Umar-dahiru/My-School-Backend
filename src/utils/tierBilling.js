export function calculateTierQuote({ studentCount, pricePerStudentKobo, minimumInvoiceKobo }) {
  const values = { studentCount, pricePerStudentKobo, minimumInvoiceKobo };
  for (const [name, value] of Object.entries(values)) {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new TypeError(`${name} must be a non-negative safe integer.`);
    }
  }

  const calculated = studentCount * pricePerStudentKobo;
  if (!Number.isSafeInteger(calculated)) {
    throw new RangeError('The calculated invoice exceeds the supported integer range.');
  }

  return {
    studentCount,
    pricePerStudentKobo,
    minimumInvoiceKobo,
    totalKobo: Math.max(calculated, minimumInvoiceKobo),
    minimumApplied: calculated < minimumInvoiceKobo,
    currency: 'NGN',
  };
}
