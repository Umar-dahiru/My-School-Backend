import { query, queryOne, currentTenantId } from '../db.js';
import { isAwaitingCompletion } from './sheetRules.js';

function requireSchoolId() {
  const schoolId = currentTenantId();
  if (!schoolId) throw new Error('School context is required for school insights.');
  return schoolId;
}

const LEVEL_ORDER = `coalesce((select ss.sort_order from school_sections ss where ss.school_id = c.school_id and ss.name = c.level), 9999)`;


/**
 * One row for every class + subject (a "score sheet") with how far it has got.
 * Pass teacherId to see only that teacher's sheets.
 *
 * A class + subject counts when the class offers the subject (Classes page) or a
 * teacher is assigned to it (Assignments).
 */
export async function loadSheetStatuses({ year, term, teacherId = null }) {
  const schoolId = requireSchoolId();
  const { rows } = await query(
    `with pairs as (
       select class_id, subject_id from class_subjects where school_id = $1
       union
       select class_id, subject_id from teacher_assignments where school_id = $1 and status = 'active'
     )
     select c.id   as "classId",
            c.name as "className",
            c.level,
            sub.id   as "subjectId",
            sub.name as "subjectName",
            (select count(*) from students st
              where st.school_id = $1 and st.class_id = c.id and st.status = 'Active')::int as students,
            (select count(*) from assessments a
               join students st on st.id = a.student_id and st.school_id = a.school_id
              where a.school_id = $1 and a.subject_id = sub.id and a.academic_year = $2 and a.term = $3
                and st.class_id = c.id and st.status = 'Active')::int as entered,
            (select count(*) from assessments a
               join students st on st.id = a.student_id and st.school_id = a.school_id
              where a.school_id = $1 and a.class_id = c.id and a.subject_id = sub.id
                and a.academic_year = $2 and a.term = $3
                and st.class_id = c.id and st.status = 'Active'
                and (a.ca1 is null or a.ca2 is null or a.ca3 is null or a.exam is null))::int as "incompleteStudents",
            coalesce((select json_agg(
                json_build_object(
                  'studentName', st.full_name,
                  'admissionNo', st.admission_no,
                  'missing', array_remove(array[
                    case when a.ca1 is null then 'CA1' end,
                    case when a.ca2 is null then 'CA2' end,
                    case when a.ca3 is null then 'CA3' end,
                    case when a.exam is null then 'Exam' end
                  ], null)
                ) order by st.full_name
              )
               from assessments a
               join students st on st.id = a.student_id and st.school_id = a.school_id
              where a.school_id = $1 and a.class_id = c.id and a.subject_id = sub.id
                and a.academic_year = $2 and a.term = $3
                and st.class_id = c.id and st.status = 'Active'
                and (a.ca1 is null or a.ca2 is null or a.ca3 is null or a.exam is null)
            ), '[]'::json) as "incompleteDetails",
            (select count(*) from assessment_drafts d
               join students st on st.id = d.student_id
              where d.school_id = $1 and d.sheet_id = sh.id
                and st.school_id = d.school_id and st.class_id = c.id and st.status = 'Active')::int as drafted,
            coalesce(sh.status, 'not_started') as status,
            sh.submitted_at as "submittedAt",
            sh.reviewed_at  as "reviewedAt",
            sh.review_note  as "reviewNote",
            (select string_agg(distinct u.name, ', ')
               from teacher_assignments ta
               join users u on u.id = ta.teacher_id
              where ta.school_id = $1 and ta.class_id = c.id and ta.subject_id = sub.id
                and ta.status = 'active' and ta.academic_year = $2) as teachers
       from pairs p
       join classes c   on c.id = p.class_id and c.school_id = $1 and c.status = 'active'
       join subjects sub on sub.id = p.subject_id and sub.school_id = $1 and sub.status = 'active'
       left join assessment_sheets sh
              on sh.school_id = $1 and sh.class_id = c.id and sh.subject_id = sub.id
             and sh.academic_year = $2 and sh.term = $3
      where ($4::uuid is null
             or exists (select 1 from teacher_assignments mine
                         where mine.school_id = $1 and mine.teacher_id = $4
                           and mine.class_id = c.id
                           and mine.subject_id = sub.id
                           and mine.status = 'active'))
      order by ${LEVEL_ORDER}, c.name, sub.name`,
    [schoolId, year, term, teacherId]
  );

  return rows;
}


/**
 * Classes and subjects that have nobody teaching them this session.
 *
 *   classes   no class teacher, or no subject teachers at all
 *   pairs     a subject a class offers that has no teacher in that class
 *   subjects  a subject with no teacher in any class
 */
export async function loadCoverage(year) {
  const schoolId = requireSchoolId();
  const { rows: classRows } = await query(
    `select c.id, c.name, c.level,
            (c.class_teacher_id is not null and coalesce(u.status, '') = 'active') as "hasClassTeacher",
            (select count(distinct ta.teacher_id)
               from teacher_assignments ta
               join users tu on tu.id = ta.teacher_id
              where ta.school_id = $1 and ta.class_id = c.id and ta.status = 'active'
                and ta.academic_year = $2 and tu.status = 'active')::int as "subjectTeachers"
       from classes c
       left join users u on u.id = c.class_teacher_id
      where c.school_id = $1 and c.status = 'active'
      order by ${LEVEL_ORDER}, c.name`,
    [schoolId, year]
  );

  const classes = classRows
    .filter((row) => !row.hasClassTeacher || row.subjectTeachers === 0)
    .map((row) => ({
      id: row.id,
      name: row.name,
      level: row.level,
      noClassTeacher: !row.hasClassTeacher,
      noSubjectTeachers: row.subjectTeachers === 0,
    }));

  const { rows: pairs } = await query(
    `with pairs as (
       select class_id, subject_id from class_subjects where school_id = $1
       union
       select class_id, subject_id from teacher_assignments where school_id = $1 and status = 'active'
     )
     select c.id as "classId", c.name as "className", c.level,
            sub.id as "subjectId", sub.name as "subjectName"
       from pairs p
       join classes c    on c.id = p.class_id and c.school_id = $1 and c.status = 'active'
       join subjects sub on sub.id = p.subject_id and sub.school_id = $1 and sub.status = 'active'
      where c.school_id = $1 and sub.school_id = $1
        and not exists (
              select 1
                from teacher_assignments ta
                join users u on u.id = ta.teacher_id
               where ta.school_id = $1 and ta.class_id = p.class_id and ta.subject_id = p.subject_id
                 and ta.status = 'active' and ta.academic_year = $2
                 and u.status = 'active')
      order by ${LEVEL_ORDER}, c.name, sub.name`,
    [schoolId, year]
  );

  const { rows: subjectRows } = await query(
    `with pairs as (
       select class_id, subject_id from class_subjects where school_id = $1
       union
       select class_id, subject_id from teacher_assignments where school_id = $1 and status = 'active'
     )
     select sub.id, sub.name, sub.code,
            (select count(distinct p.class_id)
               from pairs p
               join classes c on c.id = p.class_id and c.school_id = $1 and c.status = 'active'
              where p.subject_id = sub.id)::int as "classesOffered",
            (select count(distinct ta.teacher_id)
               from teacher_assignments ta
               join users u on u.id = ta.teacher_id
              where ta.school_id = $1 and ta.subject_id = sub.id and ta.status = 'active'
                and ta.academic_year = $2 and u.status = 'active')::int as teachers
       from subjects sub
      where sub.school_id = $1 and sub.status = 'active'
      order by sub.name`,
    [schoolId, year]
  );

  const subjects = subjectRows
    .filter((row) => row.teachers === 0)
    .map((row) => ({
      id: row.id,
      name: row.name,
      code: row.code,
      classesOffered: row.classesOffered,
      notOffered: row.classesOffered === 0,
    }));

  return { classes, pairs, subjects };
}


/** The numbers shown in the "Needs attention" strip on the admin dashboard. */
export async function loadAttention() {
  const schoolId = requireSchoolId();
  const settings = await queryOne(
    'select academic_year as year, current_term as term from settings where school_id = $1'
    , [schoolId]
  );

  const sheets = await loadSheetStatuses({ year: settings.year, term: settings.term });
  const withStudents = sheets.filter((sheet) => sheet.students > 0);
  const coverage = await loadCoverage(settings.year);

  const requests = await queryOne(
    "select count(*)::int as total from attendance_edit_requests where school_id = $1 and status = 'pending'"
    , [schoolId]
  );

  return {
    year: settings.year,
    term: settings.term,
    pendingApprovals: withStudents.filter((sheet) => sheet.status === 'submitted').length,
    awaitingCompletion: withStudents.filter((sheet) => isAwaitingCompletion(sheet.status)).length,
    classesWithoutTeachers: coverage.classes.length,
    subjectsWithoutTeachers: coverage.subjects.length,
    pairsWithoutTeachers: coverage.pairs.length,
    pendingAttendanceRequests: requests.total,
  };
}
