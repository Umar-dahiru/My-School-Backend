import { query, currentTenantId } from '../db.js';

/** Return section names configured by the authenticated school. */
export async function getSchoolSections(client = null, { activeOnly = false } = {}) {
  const schoolId = currentTenantId();
  if (!schoolId) throw new Error('School context is required to read education sections.');
  const run = client ? (sql, params) => client.query(sql, params) : query;
  const { rows } = await run(
    `select id, name, sort_order as "sortOrder", status
       from school_sections
      where school_id = $1 ${activeOnly ? "and status = 'active'" : ''}
      order by sort_order, name`,
    [schoolId]
  );
  return rows;
}

/** Return only the authenticated school's elective-course policy. */
export async function getEducationLevelSettings(client = null) {
  const schoolId = currentTenantId();
  if (!schoolId) throw new Error('School context is required to read education settings.');
  const run = client ? (sql, params) => client.query(sql, params) : query;
  const { rows } = await run(
    `select ss.name as level,
            coalesce(els.electives_enabled, false) as "electivesEnabled"
       from school_sections ss
       left join education_level_settings els
              on els.school_id = ss.school_id and els.level = ss.name
      where ss.school_id = $1
      order by ss.sort_order, ss.name`,
    [schoolId]
  );
  return Object.fromEntries(rows.map((row) => [
    row.level,
    { electivesEnabled: row.electivesEnabled },
  ]));
}

export async function electivesEnabledForLevel(level, client = null) {
  const settings = await getEducationLevelSettings(client);
  return settings[level]?.electivesEnabled === true;
}
