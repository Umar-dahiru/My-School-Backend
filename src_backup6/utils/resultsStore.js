import { scoresChanged } from './sheetRules.js';


/**
 * Write the final scores of a sheet. Call this inside a transaction.
 *
 * - New students get a new record, existing ones are updated.
 * - When a score that was already saved is changed, the old and new values are written
 *   to result_corrections together with the reason and the person who changed it.
 */
export async function saveOfficialScores(client, input) {
  const { classId, subjectId, year, term, records, teacherId, user, reason } = input;
  const studentIds = records.map((record) => record.studentId);

  const { rows: existing } = await client.query(
    `select student_id, ca1, ca2, ca3, exam
       from assessments
      where student_id = any($1) and subject_id = $2 and academic_year = $3 and term = $4`,
    [studentIds, subjectId, year, term]
  );

  const before = new Map(existing.map((row) => [row.student_id, row]));
  const changes = [];
  let created = 0;
  let updated = 0;

  for (const record of records) {
    const old = before.get(record.studentId);

    await client.query(
      `insert into assessments (
         student_id, class_id, subject_id, teacher_id,
         academic_year, term, ca1, ca2, ca3, exam
       )
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       on conflict (student_id, subject_id, term, academic_year)
       do update set
         ca1 = excluded.ca1,
         ca2 = excluded.ca2,
         ca3 = excluded.ca3,
         exam = excluded.exam,
         class_id = excluded.class_id,
         teacher_id = excluded.teacher_id,
         updated_at = now()`,
      [
        record.studentId, classId, subjectId, teacherId,
        year, term, record.ca1, record.ca2, record.ca3, record.exam,
      ]
    );

    if (old) updated += 1; else created += 1;

    if (scoresChanged(old, record)) {
      changes.push({ record, old });
    }
  }

  if (changes.length > 0) {
    const { rows: students } = await client.query(
      'select id, full_name, admission_no from students where id = any($1)',
      [changes.map((change) => change.record.studentId)]
    );
    const studentById = new Map(students.map((student) => [student.id, student]));

    const { rows: [classRow] } = await client.query('select name from classes where id = $1', [classId]);
    const { rows: [subjectRow] } = await client.query('select name from subjects where id = $1', [subjectId]);

    for (const { record, old } of changes) {
      const student = studentById.get(record.studentId);

      await client.query(
        `insert into result_corrections (
           student_id, student_name, admission_no, class_id, class_name,
           subject_id, subject_name, academic_year, term,
           old_ca1, old_ca2, old_ca3, old_exam,
           new_ca1, new_ca2, new_ca3, new_exam,
           reason, changed_by, changed_by_name
         )
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)`,
        [
          record.studentId, student?.full_name || 'Unknown student', student?.admission_no || '',
          classId, classRow?.name || '', subjectId, subjectRow?.name || '', year, term,
          old.ca1, old.ca2, old.ca3, old.exam,
          record.ca1, record.ca2, record.ca3, record.exam,
          reason || '', user.id, user.name,
        ]
      );
    }
  }

  return { created, updated, corrected: changes.length };
}
