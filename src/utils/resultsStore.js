import { scoresChanged } from './sheetRules.js';


/**
 * Write the final scores of a sheet. Call this inside a transaction.
 * All reads and writes are explicitly constrained to the authenticated school.
 */
export async function saveOfficialScores(client, input) {
  const { classId, subjectId, year, term, records, teacherId, user, reason } = input;
  const schoolId = user?.schoolId;
  if (!schoolId) throw new Error('School context is required to save official scores.');

  const studentIds = records.map((record) => record.studentId);

  const { rows: existing } = await client.query(
    `select student_id, ca1, ca2, ca3, exam
       from assessments
      where school_id = $1 and student_id = any($2)
        and class_id = $3 and subject_id = $4
        and academic_year = $5 and term = $6`,
    [schoolId, studentIds, classId, subjectId, year, term]
  );

  const before = new Map(existing.map((row) => [row.student_id, row]));
  const changes = [];
  const verificationChangedStudentIds = new Set();
  let created = 0;
  let updated = 0;

  for (const record of records) {
    const old = before.get(record.studentId);
    await client.query(
      `insert into assessments (
         school_id, student_id, class_id, subject_id, teacher_id,
         academic_year, term, ca1, ca2, ca3, exam
       )
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       on conflict (school_id, student_id, subject_id, term, academic_year)
       do update set
         ca1 = excluded.ca1, ca2 = excluded.ca2, ca3 = excluded.ca3,
         exam = excluded.exam, class_id = excluded.class_id,
         teacher_id = excluded.teacher_id, updated_at = now()`,
      [
        schoolId, record.studentId, classId, subjectId, teacherId,
        year, term, record.ca1, record.ca2, record.ca3, record.exam,
      ]
    );
    if (old) updated += 1; else created += 1;
    if (!old || scoresChanged(old, record)) verificationChangedStudentIds.add(record.studentId);
    if (scoresChanged(old, record)) changes.push({ record, old });
  }

  if (verificationChangedStudentIds.size > 0) {
    // A published verification link represents the exact report data at issue time.
    // Revoke it for both first-time score entries and later score corrections.
    await client.query(
      `delete from report_card_verification_tokens
        where school_id = $1 and class_id = $2 and academic_year = $3 and term = $4
          and student_id = any($5::uuid[])`,
      [schoolId, classId, year, term, [...verificationChangedStudentIds]]
    );
  }

  if (changes.length > 0) {
    const changedStudentIds = changes.map((change) => change.record.studentId);
    const { rows: students } = await client.query(
      'select id, full_name, admission_no from students where school_id = $1 and id = any($2)',
      [schoolId, changedStudentIds]
    );
    const studentById = new Map(students.map((student) => [student.id, student]));
    const { rows: [classRow] } = await client.query(
      'select name from classes where school_id = $1 and id = $2',
      [schoolId, classId]
    );
    const { rows: [subjectRow] } = await client.query(
      'select name from subjects where school_id = $1 and id = $2',
      [schoolId, subjectId]
    );

    for (const { record, old } of changes) {
      const student = studentById.get(record.studentId);
      await client.query(
        `insert into result_corrections (
           school_id, student_id, student_name, admission_no, class_id, class_name,
           subject_id, subject_name, academic_year, term,
           old_ca1, old_ca2, old_ca3, old_exam,
           new_ca1, new_ca2, new_ca3, new_exam,
           reason, changed_by, changed_by_name
         )
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21)`,
        [
          schoolId, record.studentId, student?.full_name || 'Unknown student', student?.admission_no || '',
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
