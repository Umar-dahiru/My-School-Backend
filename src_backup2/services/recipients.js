import { query } from '../db.js';
import { firstPhone, toInternational } from '../utils/phone.js';

const EMAIL_PATTERN = /^\S+@\S+\.\S+$/;


/**
 * Parents who should receive an announcement, one entry per parent.
 * Brothers and sisters with the same guardian phone or email are merged.
 *
 *   phone      what is written in the student record
 *   sms        the first valid Nigerian mobile number (08031234567), or null
 *   whatsapp   the same number in international form (2348031234567), or null
 *   email      a valid email address, or ""
 */
export async function findParents(announcement) {
  const params = [];
  const conditions = [`s.status = 'Active'`];

  if (announcement.audience === 'parents_level') {
    params.push(announcement.level);
    conditions.push(`c.level = $${params.length}`);
  }

  if (announcement.audience === 'parents_class') {
    params.push(announcement.classId);
    conditions.push(`s.class_id = $${params.length}`);
  }

  const { rows } = await query(
    `select s.id,
            s.full_name as student,
            s.guardian_name  as "guardianName",
            s.guardian_phone as phone,
            s.guardian_email as email
       from students s
       join classes c on c.id = s.class_id
      where ${conditions.join(' and ')}
      order by s.full_name`,
    params
  );

  const parents = new Map();

  for (const row of rows) {
    const sms = firstPhone(row.phone);
    const email = EMAIL_PATTERN.test(row.email || '') ? row.email.trim().toLowerCase() : '';
    const key = sms || email || row.id;

    if (!parents.has(key)) {
      parents.set(key, {
        guardianName: row.guardianName,
        phone: row.phone,
        sms,
        whatsapp: toInternational(row.phone),
        email,
        students: [],
      });
    }

    const parent = parents.get(key);

    parent.students.push(row.student);

    if (!parent.email && email) {
      parent.email = email;
    }
  }

  return [...parents.values()];
}


/** Administrators and/or teachers who should receive a staff announcement. */
export async function findStaff(announcement) {
  const roles = announcement.audience === 'teachers' ? ['teacher']
    : announcement.audience === 'admins' ? ['admin']
    : ['admin', 'teacher'];

  const { rows } = await query(
    `select id, name, email, role
       from users
      where status = 'active' and role = any($1)
      order by role, name`,
    [roles]
  );

  return rows.map((row) => ({
    ...row,
    email: EMAIL_PATTERN.test(row.email || '') ? row.email.trim().toLowerCase() : '',
  }));
}
