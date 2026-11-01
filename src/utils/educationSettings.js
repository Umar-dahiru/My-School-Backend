import { query } from '../db.js';

export const EDUCATION_LEVELS = ['Nursery', 'Primary', 'JSS', 'SSS'];

/** Return the school's elective-course policy for each education level. */
export async function getEducationLevelSettings(client = null) {
  const run = client ? (sql, params) => client.query(sql, params) : query;
  const { rows } = await run(
    'select level, electives_enabled as "electivesEnabled" from education_level_settings',
    []
  );
  const settings = Object.fromEntries(
    EDUCATION_LEVELS.map((level) => [level, { electivesEnabled: false }])
  );
  rows.forEach((row) => {
    settings[row.level] = { electivesEnabled: row.electivesEnabled };
  });
  return settings;
}

export async function electivesEnabledForLevel(level, client = null) {
  const settings = await getEducationLevelSettings(client);
  return settings[level]?.electivesEnabled === true;
}
