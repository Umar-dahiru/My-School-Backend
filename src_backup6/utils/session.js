/**
 * Nigerian school sessions start in September.
 * Example: in October 2026 the session is "2026/2027".
 */
export function currentSessionYear() {
  const today = new Date();
  const startYear = today.getMonth() >= 8 ? today.getFullYear() : today.getFullYear() - 1;

  return `${startYear}/${startYear + 1}`;
}
