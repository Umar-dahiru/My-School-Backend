import { query, currentTenantId } from '../db.js';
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
  const schoolId = currentTenantId();
  if (!schoolId) throw new Error('School context is required to resolve announcement recipients.');
  const params = [schoolId];
  const conditions = [`s.school_id = $1`, `s.status = 'Active'`];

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
       join classes c on c.id = s.class_id and c.school_id = s.school_id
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
  const schoolId = currentTenantId();
  if (!schoolId) throw new Error('School context is required to resolve announcement recipients.');
  const roles = announcement.audience === 'teachers' ? ['teacher']
    : announcement.audience === 'admins' ? ['school_admin']
    : ['school_admin', 'teacher'];

  const { rows } = await query(
    `select u.id, u.name, u.email, m.role
       from school_memberships m
       join users u on u.id = m.user_id
      where m.school_id = $1 and m.status = 'active'
        and m.role = any($2) and u.status = 'active'
      order by m.role, u.name`,
    [schoolId, roles]
  );

  return rows.map((row) => ({
    ...row,
    email: EMAIL_PATTERN.test(row.email || '') ? row.email.trim().toLowerCase() : '',
  }));
}
