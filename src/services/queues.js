import { query, currentTenantId } from '../db.js';
import { config } from '../config.js';
import { findParents, findStaff } from './recipients.js';

function currentSchoolId() {
  const schoolId = currentTenantId();
  if (!schoolId) throw new Error('School context is required to queue announcement deliveries.');
  return schoolId;
}


/**
 * Make sure every address has a waiting row, in blocks of config.email.blockSize
 * (so a problem with one block never stops the others). Safe to call again: addresses
 * that already have a row are left alone.
 *
 * people: [{ email, name }]
 */
export async function queueEmails(announcementId, people) {
  const emails = new Map();

  people.forEach((person) => {
    if (person.email) emails.set(person.email, person.name || '');
  });

  const { rows: existing } = await query(
    'select email from announcement_deliveries where school_id = $1 and announcement_id = $2',
    [currentSchoolId(), announcementId]
  );

  const known = new Set(existing.map((row) => row.email));
  let position = known.size;

  for (const [email, name] of emails) {
    if (known.has(email)) continue;

    const batch = Math.floor(position / config.email.blockSize) + 1;

    await query(
      `insert into announcement_deliveries (school_id, announcement_id, email, guardian_name, batch)
       values ($1, $2, $3, $4, $5)
       on conflict (school_id, announcement_id, email) do nothing`,
      [currentSchoolId(), announcementId, email, name, batch]
    );

    position += 1;
  }

  return emails.size;
}


/** The same for SMS: one row per unique mobile number (brothers and sisters share one). */
export async function queueSms(announcementId, parents) {
  const phones = new Map();

  parents.forEach((parent) => {
    if (parent.sms) phones.set(parent.sms, parent.guardianName || '');
  });

  const { rows: existing } = await query(
    'select phone from announcement_sms where school_id = $1 and announcement_id = $2',
    [currentSchoolId(), announcementId]
  );

  const known = new Set(existing.map((row) => row.phone));
  let position = known.size;

  for (const [phone, name] of phones) {
    if (known.has(phone)) continue;

    const batch = Math.floor(position / config.sms.blockSize) + 1;

    await query(
      `insert into announcement_sms (school_id, announcement_id, phone, guardian_name, batch)
       values ($1, $2, $3, $4, $5)
       on conflict (school_id, announcement_id, phone) do nothing`,
      [currentSchoolId(), announcementId, phone, name, batch]
    );

    position += 1;
  }

  return phones.size;
}


const PARENT_AUDIENCES = ['parents_all', 'parents_level', 'parents_class'];


/** Queue the emails of an announcement: parents, or the staff it is addressed to. */
export async function queueAnnouncementEmails(announcement) {
  if (PARENT_AUDIENCES.includes(announcement.audience)) {
    const parents = await findParents(announcement);

    return queueEmails(announcement.id, parents.map((parent) => ({ email: parent.email, name: parent.guardianName })));
  }

  const staff = await findStaff(announcement);

  return queueEmails(announcement.id, staff.map((person) => ({ email: person.email, name: person.name })));
}


/** Queue the SMS messages of an announcement (parents only). */
export async function queueAnnouncementSms(announcement) {
  return queueSms(announcement.id, await findParents(announcement));
}


/** Queue SMS messages for plain phone numbers (not tied to a parent). */
export async function queueSmsNumbers(announcementId, numbers) {
  const unique = [...new Set(numbers)];
  let position = 0;

  for (const phone of unique) {
    const batch = Math.floor(position / config.sms.blockSize) + 1;

    await query(
      `insert into announcement_sms (school_id, announcement_id, phone, guardian_name, batch)
       values ($1, $2, $3, '', $4)
       on conflict (school_id, announcement_id, phone) do nothing`,
      [currentSchoolId(), announcementId, phone, batch]
    );

    position += 1;
  }

  return unique.length;
}
