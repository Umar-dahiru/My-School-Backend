/**
 * Which attendance dates can a teacher change without asking for permission?
 *
 * "editDays" comes from Settings. With 3, a teacher can take or change attendance
 * for today and the 3 days before it. Older dates need an approved request.
 * Dates are plain text like "2026-10-19", so there are no time zone surprises.
 */
export function addDays(dateText, days) {
  const [year, month, day] = dateText.split('-').map(Number);
  const moved = new Date(Date.UTC(year, month - 1, day + days));

  return moved.toISOString().slice(0, 10);
}


export function isDateLocked(dateText, todayText, editDays) {
  return dateText < addDays(todayText, -editDays);
}


/** The oldest date a teacher may edit freely. */
export function oldestOpenDate(todayText, editDays) {
  return addDays(todayText, -editDays);
}
