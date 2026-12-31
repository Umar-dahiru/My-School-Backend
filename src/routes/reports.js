import { Router } from 'express';
import { config } from '../config.js';
import { createHash } from 'node:crypto';
import { createReportVerificationToken } from '../utils/reportVerificationToken.js';
import { z } from 'zod';
import { query, queryOne, transaction, currentTenantId } from '../db.js';
import { httpError } from '../middleware/errors.js';
import { logActivity } from '../utils/activity.js';
import { canViewClass } from '../utils/access.js';
import { getLevelGradingConfig, gradeForConfig, gradeKeyForConfig } from '../utils/gradingConfig.js';
import { adminOnly } from '../middleware/auth.js';
import { approvedOnly as approvedSql } from '../utils/approval.js';
import { loadReportExtras, canonicalLevel } from '../utils/reportExtras.js';
import { recommend, sessionDates } from '../utils/promotionRule.js';
import { mergeDevelopmentSettings, reportTemplateTraitIdForDesign } from '../utils/reportDevelopment.js';
import { mapReportCardToDocumentData } from '../utils/documentReportCardData.js';
import { cumulativeScoreOrNull } from '../utils/cumulativeScore.js';

const router = Router();


const periodSchema = z.object({
  year: z.string().min(4),
  term: z.enum(['First Term', 'Second Term', 'Third Term']),
});

const headTeacherSchema = z.object({
  year: z.string().min(4),
  term: z.enum(['First Term', 'Second Term', 'Third Term']),
  headTeacherName: z.string().trim().max(100).default(''),
  headTeacherSignature: z.string().max(300000).optional(),
});
const HEAD_TEACHER_SIGNATURE_PATTERN = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;

const developmentRatingMapSchema = z.record(z.number().int().min(1).max(10).nullable());
const developmentRecordSchema = z.object({
  studentId: z.string().uuid(),
  ratings: z.object({
    affective: developmentRatingMapSchema.default({}),
    psychomotor: developmentRatingMapSchema.default({}),
  }).strict(),
  teacherComment: z.string().trim().max(500).default(''),
}).strict();
const developmentInputSchema = z.object({
  year: z.string().min(4),
  term: z.enum(['First Term', 'Second Term', 'Third Term']),
  records: z.array(developmentRecordSchema).min(1).max(500),
}).strict();



/**
 * Students who belong on a class report for a session.
 * This includes students who have since been promoted or have graduated,
 * so old report cards keep working after promotion.
 *
 * A student is included when they:
 *   - have scores recorded in that class for that session, or
 *   - were moved out of that class (class history) in that session, or
 *   - are in that class right now and the session is the current one.
 */
/**
 * Produce an individual Head Teacher comment from the student's result.
 * Uses the configured overall grade plus the strongest/weakest recorded subjects.
 */
function buildHeadTeacherComment({ average, grade, records, missing }) {
  if (average == null) {
    if (missing.length) {
      return 'Assessment is incomplete or awaiting approval. Please complete the outstanding subject results.';
    }
    return 'There is not enough assessment data to evaluate this student at this time.';
  }

  const rankedSubjects = [...records].sort((a, b) => Number(b.total) - Number(a.total));
  const strongest = rankedSubjects[0]?.subject || '';
  const weakest = rankedSubjects.at(-1)?.subject || '';
  const score = Number(average).toFixed(1);

  switch (grade) {
    case 'A':
      return `Excellent performance (${score}%). Particularly strong in ${strongest || 'the assessed subjects'}. Keep up this outstanding effort.`;
    case 'B':
      return weakest && strongest && weakest !== strongest
        ? `Very good performance (${score}%). Strong work in ${strongest}; continue improving in ${weakest}.`
        : `Very good performance (${score}%). Build on your strengths and keep working towards an even higher standard.`;
    case 'C':
      return `Good performance (${score}%). Continue regular revision and give extra attention to ${weakest || 'challenging subjects'}.`;
    case 'D':
      return `Fair performance (${score}%). More practice is needed, especially in ${weakest || 'the weaker subjects'}.`;
    case 'E':
      return `Pass performance (${score}%). Greater consistency and focused study are needed, particularly in ${weakest || 'the weaker subjects'}.`;
    case 'F':
      return `Performance needs improvement (${score}%). Seek support and focus on strengthening ${weakest || 'the weaker subjects'}.`;
    default:
      return `Overall performance is ${score}%. Continue working steadily across all subjects.`;
  }
}

async function findClassStudents(classId, year, term = null) {
  const schoolId = currentTenantId();
  if (!schoolId) throw httpError(401, 'School context is required.');
  const { rows } = await query(
    `select s.id,
            s.admission_no as "admissionNo",
            s.full_name as name,
            s.gender,
            (s.photo_path is not null) as "hasPhoto",
            s.elective_subject_id as "electiveSubjectId"
       from students s
      where s.school_id = $1 and (
            s.id in (select student_id from assessments
                      where school_id = $1 and class_id = $2 and academic_year = $3
                        and ($4::text is null or term = $4))
         or s.id in (select student_id from student_class_history
                      where school_id = $1 and class_id = $2 and academic_year = $3)
         or (s.class_id = $2 and s.status = 'Active'
             and $3 = (select academic_year from settings where school_id = $1)))
      order by s.full_name`,
    [schoolId, classId, year, term]
  );

  return rows;
}


/**
 * Build the full report for one class.
 *
 * Rules:
 *  - The average uses only subjects that have a recorded score.
 *    A missing score is never counted as zero.
 *  - Only students with every required subject result are ranked.
 *  - Positions use dense ranking: tied students share a position and the
 *    next distinct result receives the next consecutive position (1, 1, 2).
 */
async function buildClassReport(classId, year, term, { onlyApproved = false, withExtras = false } = {}) {
  const classRow = await queryOne(
    `select c.id, c.name, c.level, coalesce(tp.display_name, u.name) as "classTeacherName"
       from classes c
       left join school_teacher_profiles tp on tp.school_id = c.school_id and tp.user_id = c.class_teacher_id
       left join users u on u.id = c.class_teacher_id
      where c.school_id = $1 and c.id = $2`,
    [currentTenantId(), classId]
  );

  if (!classRow) {
    throw httpError(404, 'Class not found.');
  }

  const students = await findClassStudents(classId, year, term);
  const studentIds = students.map((student) => student.id);
  const { rows: enrollmentRows } = studentIds.length ? await query(
    `select s.id as "studentId", cs.subject_id as "subjectId", sub.name as subject
       from students s
       join class_subjects cs on cs.school_id = $1 and cs.class_id = $2
       join subjects sub on sub.school_id = $1 and sub.id = cs.subject_id
      where s.school_id = $1 and s.id = any($3::uuid[])
        and (cs.subject_type = 'general' or s.elective_subject_id = cs.subject_id)
      union
     select s.id as "studentId", a.subject_id as "subjectId", sub.name as subject
       from students s join assessments a on a.school_id = s.school_id and a.student_id = s.id
       join subjects sub on sub.school_id = a.school_id and sub.id = a.subject_id
      where s.school_id = $1 and s.id = any($3::uuid[]) and a.class_id = $2 and a.academic_year = $4
        and ($5::text is null or a.term = $5)
        and (s.class_id <> $2 or exists (select 1 from class_subjects cs where cs.school_id = $1 and cs.class_id = $2 and cs.subject_id = a.subject_id and (cs.subject_type = 'general' or s.elective_subject_id = cs.subject_id)))`,
    [currentTenantId(), classId, studentIds, year, term]
  ) : { rows: [] };
  const enrolledByStudent = new Map();
  for (const row of enrollmentRows) {
    if (!enrolledByStudent.has(row.studentId)) enrolledByStudent.set(row.studentId, new Map());
    enrolledByStudent.get(row.studentId).set(row.subjectId, row.subject);
  }

  const { rows: scores } = await query(
    `select a.student_id as "studentId",
            a.subject_id as "subjectId",
            sub.name     as subject,
            a.ca1, a.ca2, a.ca3, a.exam, a.total,
            sh.grading_config as "gradingConfig"
       from assessments a
       join subjects sub on sub.school_id = a.school_id and sub.id = a.subject_id
       left join assessment_sheets sh
              on sh.school_id = a.school_id and sh.class_id = a.class_id and sh.subject_id = a.subject_id
             and sh.academic_year = a.academic_year and sh.term = a.term
      where a.school_id = $1 and a.student_id = any($2)
        and a.academic_year = $3
        and a.term = $4
        and a.class_id = $6
        and ${approvedSql('a', '$5')}
      order by sub.name`,
    [currentTenantId(), students.map((student) => student.id), year, term, onlyApproved, classId]
  );

  const fallbackGradingConfig = await getLevelGradingConfig(classRow.level);

  // Subjects whose scores exist but are not approved yet (left out of printed report cards).
  let pendingSubjects = [];

  if (onlyApproved) {
    const { rows } = await query(
      `select distinct sub.name
         from assessments a
         join subjects sub on sub.school_id = a.school_id and sub.id = a.subject_id
        where a.school_id = $1 and a.student_id = any($2)
          and a.academic_year = $3
          and a.term = $4
          and a.class_id = $6
          and not ${approvedSql('a', '$5')}
        order by sub.name`,
      [currentTenantId(), students.map((student) => student.id), year, term, true, classId]
    );

    pendingSubjects = rows.map((row) => row.name);
  }

  // Union of subjects enrolled by at least one student in this class.
  const subjectMap = new Map();
  for (const enrolled of enrolledByStudent.values()) for (const [id, name] of enrolled) subjectMap.set(id, name);
  const expectedSubjects = [...subjectMap.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));

  const headTeacher = await queryOne(
    `select head_teacher_name as "name", signature
       from report_head_teacher_signatures
      where school_id = $1 and class_id = $2 and academic_year = $3 and term = $4`,
    [currentTenantId(), classId, year, term]
  );
  // Pre-index report data before per-student PDF preparation.
// Index scores once by student and subject. The previous implementation
  // scanned every assessment for every student, then scanned each student's
  // records again for every enrolled subject (O(students × assessments)).
  const scoresByStudent = new Map();
  for (const score of scores) {
    let studentScores = scoresByStudent.get(score.studentId);
    if (!studentScores) {
      studentScores = new Map();
      scoresByStudent.set(score.studentId, studentScores);
    }
    studentScores.set(score.subjectId, score);
  }

  const rows = students.map((student) => {
    const enrolled = enrolledByStudent.get(student.id) || new Map();
    const studentScores = scoresByStudent.get(student.id) || new Map();

    // Preserve the SQL subject-name ordering used by the original PDF output.
    const records = [...studentScores.values()]
      .filter((score) => enrolled.has(score.subjectId))
      .map((score) => ({
        ...score,
        ...gradeForConfig(score.total, score.gradingConfig || fallbackGradingConfig),
      }));

    const missing = [...enrolled.entries()]
      .filter(([subjectId]) => {
        const record = studentScores.get(subjectId);
        return !record || record.total == null;
      })
      .map(([, subjectName]) => subjectName);

    const recordedTotal = records.reduce((sum, record) => sum + record.total, 0);
    const complete = enrolled.size > 0
      && missing.length === 0
      && records.length === enrolled.size
      && records.every((record) => record.total != null);
    const total = complete ? recordedTotal : null;
    const average = complete ? recordedTotal / enrolled.size : null;
    const roundedAverage = average == null ? null : Math.round(average * 100) / 100;
    const overallGrade = roundedAverage == null
      ? null
      : gradeForConfig(roundedAverage, records[0]?.gradingConfig || fallbackGradingConfig);

    return {
      student,
      totalStudents: students.length,
      records,
      enrolledSubjects: [...enrolled.entries()].map(([subjectId, subject]) => ({ subjectId, subject })),
      subjectsCount: enrolled.size,
      total,
      // Maximum score follows this student's enrolled subjects and each subject's active CA/exam configuration.
      totalPossibleScore: [...enrolled.keys()].reduce((sum, subjectId) => {
        const config = studentScores.get(subjectId)?.gradingConfig || fallbackGradingConfig;
        return sum + Number(config.examMarks || 0) + (config.caMarks || []).slice(0, Number(config.caCount || 0)).reduce((value, mark) => value + Number(mark || 0), 0);
      }, 0),
      average: roundedAverage,
      unroundedAverage: average,
      gradingBands: (records.find(record => record.gradingConfig)?.gradingConfig || fallbackGradingConfig).grades || [],
      ...(overallGrade || {}),
      missing,
      // Head Teacher comment is generated separately for every student from their own results.
      teacherComment: '',
      classTeacherName: classRow.classTeacherName || '',
      headTeacherComment: buildHeadTeacherComment({
        average: roundedAverage,
        grade: overallGrade?.grade,
        records,
        missing,
      }),
      headTeacherName: headTeacher?.name || '',
      headTeacherSignature: headTeacher?.signature || '',
      principalComment: '',
    };
  });

  // An explicitly teacher-approved AI or manually saved per-student comment
  // overrides the deterministic fallback comment for this exact class period.
  const reportStudentIds = students.map((student) => student.id);
  const { rows: savedHeadTeacherComments } = reportStudentIds.length ? await query(
    `select student_id as "studentId", comment
       from report_head_teacher_comments
      where school_id = $1 and class_id = $2
        and academic_year = $3 and term = $4
        and student_id = any($5::uuid[])`,
    [currentTenantId(), classId, year, term, reportStudentIds]
  ) : { rows: [] };
  const savedCommentByStudent = new Map(savedHeadTeacherComments.map((item) => [item.studentId, item.comment]));
  rows.forEach((row) => {
    const savedComment = savedCommentByStudent.get(row.student.id);
    if (typeof savedComment === 'string' && savedComment.trim()) {
      row.headTeacherComment = savedComment;
    }
  });

  // Class average is derived once from the completed student averages.
  const completeAverages = rows.filter(row => row.average != null).map(row => row.average);
  const classAverage = completeAverages.length
    ? Math.round((completeAverages.reduce((sum, value) => sum + value, 0) / completeAverages.length) * 100) / 100
    : null;
  rows.forEach(row => { row.classAverage = classAverage; });

  // Dense ranking: only complete result sets are eligible.
  const ranked = rows.filter((row) =>
    row.subjectsCount > 0 &&
    row.missing.length === 0 &&
    row.records.length === row.subjectsCount &&
    row.average != null
  );
  // Dense ranking from sorted distinct averages avoids filtering the full
  // ranked list separately for every student.
  const rankedAverages = [...new Set(ranked.map((row) => row.average))]
    .sort((a, b) => b - a);
  const positionByAverage = new Map(
    rankedAverages.map((average, index) => [average, index + 1]),
  );

  rows.forEach((row) => {
    const complete = row.subjectsCount > 0 && row.missing.length === 0 && row.records.length === row.subjectsCount;
    row.position = complete && ranked.length > 1 ? positionByAverage.get(row.average) ?? null : null;
    row.of = ranked.length;
    row.rankingStatus = complete ? (ranked.length > 1 ? 'Ranked' : 'Not enough students') : 'Pending';
  });

  // Header settings, dates, fees, signature and attendance are only needed for printed cards.
  let extras = null;

  if (withExtras) {
    extras = await loadReportExtras({
      level: classRow.level,
      year,
      term,
      studentIds: students.map((student) => student.id),
    });

    const developmentSettingsRow = await queryOne(
      'select settings, version from report_level_development_settings where school_id = $1 and level = $2',
      [currentTenantId(), canonicalLevel(classRow.level)]
    );
    extras.developmentSettings = {
      version: developmentSettingsRow?.version || 1,
      settings: mergeDevelopmentSettings(developmentSettingsRow?.settings, await selectedDevelopmentTemplate(currentTenantId(), classRow.level)),
    };

    const { rows: developmentRows } = studentIds.length ? await query(
      `select student_id as "studentId", ratings,
              teacher_comment as "teacherComment",
              settings_version as "settingsVersion",
              settings_snapshot as "settingsSnapshot"
         from report_student_development_assessments
        where school_id = $1 and class_id = $2 and academic_year = $3 and term = $4
          and student_id = any($5::uuid[])`,
      [currentTenantId(), classId, year, term, studentIds]
    ) : { rows: [] };
    const developmentByStudent = new Map(developmentRows.map((item) => [item.studentId, item]));
    rows.forEach((row) => {
      row.development = developmentByStudent.get(row.student.id) || null;
    });

    rows.forEach((row) => {
      row.attendance = extras.attendance[row.student.id] || null;
    });

    // Promotion is a session-level recommendation, so it is only finalised on Third Term cards.
    const promotionRules = await queryOne(
      `select require_approval as "requireApproval",
              promotion_pass_mark as "passMark",
              promotion_min_attendance as "minAttendance"
         from settings where school_id = $1`, [currentTenantId()]
    );
    const session = sessionDates(year);
    const { rows: sessionAverages } = studentIds.length ? await query(
      `select a.student_id as "studentId",
              round(avg(a.total)::numeric, 1)::float as average
         from assessments a
        where a.school_id = $1 and a.student_id = any($2)
          and a.academic_year = $3
          and ${approvedSql('a', '$4')}
        group by a.student_id`,
      [currentTenantId(), studentIds, year, Boolean(promotionRules?.requireApproval)]
    ) : { rows: [] };
    const { rows: sessionAttendance } = session && studentIds.length ? await query(
      `select student_id as "studentId",
              count(*) filter (where status in ('present', 'late'))::int as attended,
              count(*) filter (where status in ('present', 'late', 'absent'))::int as counted
         from attendance
        where school_id = $1 and student_id = any($2)
          and attendance_date between $3::date and $4::date
        group by student_id`,
      [currentTenantId(), studentIds, session.from, session.to]
    ) : { rows: [] };
    const { rows: decisions } = studentIds.length ? await query(
      `select distinct on (history.student_id) history.student_id as "studentId",
              history.action, history.to_class_id as "toClassId",
              destination.name as "toClassName"
         from student_class_history history
         left join classes destination
           on destination.school_id = history.school_id and destination.id = history.to_class_id
        where history.school_id = $1 and history.student_id = any($2) and history.academic_year = $3
        order by history.student_id, history.created_at desc`,
      [currentTenantId(), studentIds, year]
    ) : { rows: [] };
    const averageByStudent = new Map(sessionAverages.map((item) => [item.studentId, item.average]));
    const attendanceByStudent = new Map(sessionAttendance.map((item) => [
      item.studentId,
      item.counted > 0 ? Math.round((item.attended / item.counted) * 100) : null,
    ]));
    const decisionByStudent = new Map(decisions.map((item) => [item.studentId, item]));

    rows.forEach((row) => {
      if (term !== 'Third Term') {
        row.promotionRecommendation = 'Available after Third Term';
        row.promotionDecision = 'Not final';
        return;
      }
      const recommendation = recommend({
        average: averageByStudent.get(row.student.id) ?? null,
        attendanceRate: attendanceByStudent.get(row.student.id) ?? null,
        passMark: promotionRules?.passMark ?? 40,
        minAttendance: promotionRules?.minAttendance ?? 0,
      });
      row.promotionRecommendation = recommendation.recommendation;
      row.promotionReasons = recommendation.reasons;
      const decision = decisionByStudent.get(row.student.id);
      row.promotionDecision = decision?.action === 'Promoted' ? 'Promoted'
        : decision?.action === 'Repeated' ? 'Repeated'
        : decision?.action === 'Graduated' ? 'Graduated'
        : 'Pending admin confirmation';
      row.promotedToClass = decision?.toClassName || null;
    });
  }

  const dates = await queryOne('select next_term_begins::text as "nextTermBegins" from settings where school_id = $1', [currentTenantId()]);

  const reportGradingConfig = scores.find((score) => score.gradingConfig)?.gradingConfig || fallbackGradingConfig;

  return {
    class: classRow,
    gradingConfig: reportGradingConfig,
    year,
    term,
    extras,
    nextTermBegins: dates?.nextTermBegins || null,
    pendingSubjects,
    expectedSubjects,
    incomplete: rows.filter((row) => row.missing.length > 0).length,
    students: rows,
  };
}


async function loadSchool(withLogo = false) {
  const schoolId = currentTenantId();
  if (!schoolId) throw new Error('School context is required to load school report details.');
  return queryOne(
    `select school_name as "schoolName",
            short_name  as "shortName",
            address,
            principal,
            ${withLogo ? 'logo' : "'' as logo"}
       from settings where school_id = $1`, [schoolId]
  );
}


// Printed report cards show only approved results when the school requires approval.
async function approvalRequired() {
  const schoolId = currentTenantId();
  if (!schoolId) throw new Error('School context is required to load report approval settings.');
  const row = await queryOne('select require_approval as "required" from settings where school_id = $1', [schoolId]);

  return Boolean(row?.required);
}


// Stop with a clear message when nothing in the class has been approved yet.
function assertSomethingApproved(report, onlyApproved) {
  if (onlyApproved && report.expectedSubjects.length === 0 && report.pendingSubjects.length > 0) {
    throw httpError(
      409,
      `None of the results for ${report.class.name} are approved yet (${report.pendingSubjects.join(', ')}). Approve them in Results review first.`
    );
  }
}


// ---------------------------------------------------------------

/**
 * Read section-specific development assessment settings and saved ratings.
 */
async function selectedDevelopmentTemplate(schoolId, level) {
  const value = String(level || '').toLowerCase();
  const key = /nursery|early[_\\s-]*years|pre.?school|pre.?nursery/.test(value) ? 'nursery'
    : /primary|elementary/.test(value) ? 'primary'
    : /junior|jss/.test(value) ? 'jss'
    : /senior|sss/.test(value) ? 'sss'
    : value.replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  const row = await queryOne('select settings from report_card_settings where school_id = $1', [schoolId]);
  const designId = row?.settings?.designByLevel?.[key] || (key === 'nursery' ? 'nursery-ratings' : 'classic-green-sample');
  return reportTemplateTraitIdForDesign(designId);
}

router.get('/class/:classId/development', async (req, res) => {
  const { year, term } = periodSchema.parse(req.query);
  const classRow = await queryOne('select id, name, level from classes where school_id = $1 and id = $2', [currentTenantId(), req.params.classId]);
  if (!classRow) throw httpError(404, 'Class not found.');
  if (!(await canViewClass(req.user, req.params.classId))) {
    throw httpError(403, 'This is not one of your assigned classes.');
  }

  const settingsRow = await queryOne(
    'select settings, version from report_level_development_settings where school_id = $1 and level = $2',
    [currentTenantId(), canonicalLevel(classRow.level)]
  );
  const templateId = await selectedDevelopmentTemplate(currentTenantId(), classRow.level);
  const { rows } = await query(
    `select student_id as "studentId", ratings,
            teacher_comment as "teacherComment",
            settings_version as "settingsVersion",
            settings_snapshot as "settingsSnapshot"
       from report_student_development_assessments
      where school_id = $1 and class_id = $2 and academic_year = $3 and term = $4`,
    [currentTenantId(), req.params.classId, year, term]
  );

  res.json({
    class: classRow,
    year,
    term,
    settingsVersion: settingsRow?.version || 1,
    settings: mergeDevelopmentSettings(settingsRow?.settings, templateId),
    templateId,
    records: rows,
  });
});


/**
 * Save a batch of affective and psychomotor ratings with a configuration snapshot.
 */
router.put('/class/:classId/development', async (req, res) => {
  const input = developmentInputSchema.parse(req.body);
  const classRow = await queryOne('select id, name, level from classes where school_id = $1 and id = $2', [currentTenantId(), req.params.classId]);
  if (!classRow) throw httpError(404, 'Class not found.');
  if (!(await canViewClass(req.user, req.params.classId))) {
    throw httpError(403, 'This is not one of your assigned classes.');
  }

  const settingsRow = await queryOne(
    'select settings, version from report_level_development_settings where school_id = $1 and level = $2',
    [currentTenantId(), canonicalLevel(classRow.level)]
  );
  const templateId = await selectedDevelopmentTemplate(currentTenantId(), classRow.level);
  const settings = mergeDevelopmentSettings(settingsRow?.settings, templateId);
  const version = settingsRow?.version || 1;
  const allowedScores = new Set(settings.ratingScale.map((item) => item.score));
  const allowedAffective = new Set(settings.affectiveTraits.map((item) => item.id));
  const allowedPsychomotor = new Set(settings.psychomotorTraits.map((item) => item.id));

  const studentIds = [...new Set(input.records.map((item) => item.studentId))];
  if (studentIds.length !== input.records.length) {
    throw httpError(400, 'A student can appear only once in a save request.');
  }

  const { rows: existingDevelopmentRows } = studentIds.length ? await query(
    `select student_id as "studentId", ratings
       from report_student_development_assessments
      where school_id = $1 and class_id = $2 and academic_year = $3 and term = $4
        and student_id = any($5::uuid[])`,
    [currentTenantId(), req.params.classId, input.year, input.term, studentIds]
  ) : { rows: [] };
  const existingRatings = new Map(existingDevelopmentRows.map(row => [row.studentId, row.ratings || {}]));

  for (const record of input.records) {
    const previous = existingRatings.get(record.studentId) || {};
    const allowedForRecord = {
      affective: new Set([...allowedAffective, ...Object.keys(previous.affective || {})]),
      psychomotor: new Set([...allowedPsychomotor, ...Object.keys(previous.psychomotor || {})]),
    };
    for (const [group, allowed] of [['affective', allowedForRecord.affective], ['psychomotor', allowedForRecord.psychomotor]]) {
      for (const [traitId, score] of Object.entries(record.ratings[group])) {
        if (!allowed.has(traitId)) throw httpError(400, `Unknown ${group} assessment trait: ${traitId}.`);
        if (score !== null && !allowedScores.has(score)) throw httpError(400, `Invalid rating for ${traitId}.`);
      }
    }
  }

  const periodRoster = await findClassStudents(req.params.classId, input.year, input.term);
  const rosterIds = new Set(periodRoster.map((student) => student.id));
  if (studentIds.some((studentId) => !rosterIds.has(studentId))) {
    throw httpError(400, 'One or more students do not belong to this class for the selected academic period.');
  }

  const snapshot = JSON.stringify(settings);
  await transaction(async (client) => {
    for (const record of input.records) {
      await client.query(
        `insert into report_student_development_assessments
           (school_id, student_id, class_id, academic_year, term, level, ratings,
            teacher_comment, settings_version, settings_snapshot, entered_by)
         values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10::jsonb, $11)
         on conflict (school_id, student_id, class_id, academic_year, term) do update
           set ratings = excluded.ratings,
               teacher_comment = excluded.teacher_comment,
               settings_version = excluded.settings_version,
               settings_snapshot = excluded.settings_snapshot,
               entered_by = excluded.entered_by,
               updated_at = now()`,
        [
          currentTenantId(), record.studentId, req.params.classId, input.year, input.term,
          canonicalLevel(classRow.level), JSON.stringify(record.ratings), record.teacherComment,
          version, snapshot, req.user.id,
        ]
      );
    }
  });

  await logActivity(
    req.user,
    'Report development assessments saved',
    `${classRow.name}: ${input.records.length} student(s), ${input.term} ${input.year}`
  );
  res.json({ saved: input.records.length, level: classRow.level, settingsVersion: version });
});


// Student list for a class and session (includes students who moved up)
// ---------------------------------------------------------------
router.get('/class/:classId/students', async (req, res) => {
  const { year, term } = z.object({
    year: z.string().min(4),
    term: z.enum(['First Term', 'Second Term', 'Third Term']).optional(),
  }).parse(req.query);

  if (!(await canViewClass(req.user, req.params.classId))) {
    throw httpError(403, 'This is not one of your classes.');
  }

  const classRow = await queryOne(
    'select level from classes where school_id = $1 and id = $2',
    [currentTenantId(), req.params.classId]
  );
  if (!classRow) throw httpError(404, 'Class not found.');
  const layoutRow = await queryOne(
    'select sections from report_level_layouts where school_id = $1 and level = $2',
    [currentTenantId(), canonicalLevel(classRow.level)]
  );
  const savedLayout = layoutRow?.sections || {};
  const template = 'classic';
  const density = ['comfortable', 'compact', 'condensed'].includes(savedLayout.density) ? savedLayout.density : 'comfortable';
  res.json({
    data: await findClassStudents(req.params.classId, year, term),
    layout: { template, density },
  });
});


// ---------------------------------------------------------------
// Head Teacher comments and class/session signature.
// Only administrators can maintain these official report-card details.
// ---------------------------------------------------------------
router.get('/class/:classId/head-teacher', adminOnly, async (req, res) => {
  const { year, term } = periodSchema.parse(req.query);
  const classRow = await queryOne('select id, name from classes where school_id = $1 and id = $2', [currentTenantId(), req.params.classId]);
  if (!classRow) throw httpError(404, 'Class not found.');

  const headTeacher = await queryOne(
    `select head_teacher_name as "name", signature
       from report_head_teacher_signatures
      where school_id = $1 and class_id = $2 and academic_year = $3 and term = $4`,
    [currentTenantId(), req.params.classId, year, term]
  );
  res.json({
    class: classRow,
    headTeacher: headTeacher || { name: '', signature: '' },
  });
});


router.put('/class/:classId/head-teacher', adminOnly, async (req, res) => {
  const input = headTeacherSchema.parse(req.body);
  const classRow = await queryOne('select id, name from classes where school_id = $1 and id = $2', [currentTenantId(), req.params.classId]);
  if (!classRow) throw httpError(404, 'Class not found.');

  const changeSignature = input.headTeacherSignature !== undefined;
  const newSignature = input.headTeacherSignature || '';
  if (changeSignature && newSignature && !HEAD_TEACHER_SIGNATURE_PATTERN.test(newSignature)) {
    throw httpError(400, 'The Head Teacher signature must be a PNG image.');
  }

  await transaction(async (client) => {
    await client.query(
      `insert into report_head_teacher_signatures
         (school_id, class_id, academic_year, term, head_teacher_name, signature, updated_by)
       values ($1, $2, $3, $4, $5, $6, $7)
       on conflict (school_id, class_id, academic_year, term) do update
          set head_teacher_name = excluded.head_teacher_name,
              signature = case when $8::boolean then excluded.signature
                               else report_head_teacher_signatures.signature end,
              updated_by = excluded.updated_by,
              updated_at = now()`,
      [
        currentTenantId(),
        req.params.classId,
        input.year,
        input.term,
        input.headTeacherName,
        newSignature,
        req.user.id,
        changeSignature,
      ]
    );

    await logActivity(
      req.user,
      'Head Teacher report details updated',
      `${classRow.name}, ${input.term} ${input.year}: Head Teacher name/signature updated; comments are automatic`,
      client
    );
  });

  const headTeacher = await queryOne(
    `select head_teacher_name as "name", signature
       from report_head_teacher_signatures
      where school_id = $1 and class_id = $2 and academic_year = $3 and term = $4`,
    [currentTenantId(), req.params.classId, input.year, input.term]
  );
  res.json({
    headTeacher: headTeacher || { name: '', signature: '' },
  });
});


// ---------------------------------------------------------------
// JSON reports (used by the "Check missing scores" screen)
// ---------------------------------------------------------------
router.get('/class/:classId', async (req, res) => {
  const { year, term } = periodSchema.parse(req.query);

  if (!(await canViewClass(req.user, req.params.classId))) {
    throw httpError(403, 'This is not one of your classes.');
  }

  const report = await buildClassReport(req.params.classId, year, term);

  await logActivity(req.user, 'Report generated', `${report.class.name} (class), ${term} ${year}`);

  res.json({ school: await loadSchool(), ...report });
});


router.get('/student/:id', async (req, res) => {
  const { year, term } = periodSchema.parse(req.query);

  const student = await queryOne('select class_id from students where school_id = $1 and id = $2', [currentTenantId(), req.params.id]);

  if (!student) {
    throw httpError(404, 'Student not found.');
  }

  // For an old session the student may have been in a different class.
  const classId = req.query.classId || student.class_id;

  if (!(await canViewClass(req.user, classId))) {
    throw httpError(403, 'This student is not in one of your classes.');
  }

  const report = await buildClassReport(classId, year, term);
  const card = report.students.find((row) => row.student.id === req.params.id);

  if (!card) {
    throw httpError(404, 'This student has no report for that class and period.');
  }

  await logActivity(req.user, 'Report generated', `${card.student.name}, ${term} ${year}`);

  res.json({
    school: await loadSchool(),
    class: report.class,
    year,
    term,
    expectedSubjects: report.expectedSubjects,
    ...card,
  });
});


// ---------------------------------------------------------------

export function reportCardData(report, card, school) {
  const subjectRecords = new Map((card.records || []).map(record => [record.subjectId, record]));
  const subjects = (card.enrolledSubjects || []).map((enrolled, index) => {
    const record = subjectRecords.get(enrolled.subjectId);
    const numeric = value => value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value);
    return {
      no: index + 1,
      subjectId: enrolled.subjectId,
      subject: enrolled.subject,
      ca1: numeric(record?.ca1),
      ca2: numeric(record?.ca2),
      ca3: numeric(record?.ca3),
      exam: numeric(record?.exam),
      total: numeric(record?.total),
      grade: record?.grade ?? null,
      remark: record?.remark ?? null,
      gradeColor: record?.color ?? record?.gradeColor ?? null,
    };
  });
  const withResults = subjects.filter(subject => typeof subject.total === 'number' && Number.isFinite(subject.total));
  const complete = subjects.length > 0 && withResults.length === subjects.length;
  const passed = withResults.filter(subject => subject.total >= 40).length;
  const failed = withResults.filter(subject => subject.total < 40).length;
  const attendance = card.attendance || {};
  const gradingConfig = report.gradingConfig || {};
  const header = report.extras?.header || {};
  const reportSettings = report.extras || {};
  const promotionAvailable = report.term === 'Third Term';
  const gradeKey = gradeKeyForConfig(report.gradingConfig).map(item => ({
    range: item.range,
    grade: item.grade,
    label: item.remark,
    color: item.color ?? null,
  }));
  return {
    school: {
      name: school?.schoolName || school?.shortName || '',
      address: school?.address || '',
      motto: header.motto || '',
      phone: header.phone || '',
      email: header.email || '',
      website: school?.website || school?.websiteUrl || '',
      logoUrl: header.showLogo === false ? null : (school?.logo || null),
    },
    student: {
      id: card.student.id,
      name: card.student.name,
      admissionNo: card.student.admissionNo,
      gender: card.student.gender ?? null,
      className: report.class.name,
      level: report.class.level,
      hasPhoto: card.student.hasPhoto === true,
      photoUrl: card.student.photoUrl ?? null,
    },
    academic: {
      session: report.year,
      term: report.term,
      reportTitle: header.title || 'STUDENT REPORT CARD',
      dateIssued: new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' }),
    },
    class: {
      id: report.class.id,
      name: report.class.name,
      level: report.class.level,
      size: report.students.length,
    },
    subjects,
    grading: {
      caCount: Number.isInteger(gradingConfig.caCount) ? gradingConfig.caCount : null,
      caMarks: Array.isArray(gradingConfig.caMarks) ? gradingConfig.caMarks : [],
      examMarks: gradingConfig.examMarks ?? null,
      gradeKey,
    },
    summary: {
      totalSubjects: subjects.length,
      subjectsOffered: subjects.length,
      totalScoreObtained: complete ? card.total : null,
      totalPossibleScore: card.totalPossibleScore ?? null,
      studentAverage: complete ? card.average : null,
      classAverage: card.classAverage ?? null,
      positionInClass: complete ? (card.position ?? null) : null,
      classSize: report.students.length,
      subjectsWithResults: withResults.length,
      passed,
      failed,
      overallTotal: complete ? card.total : 'Pending',
      average: complete ? card.average : 'Pending',
      grade: complete ? (card.grade || '—') : 'Pending',
      position: complete ? (card.position ?? 'Not ranked') : 'Pending',
    },
    attendance: {
      daysPresent: attendance.present ?? null,
      daysAbsent: attendance.absent ?? null,
      totalSchoolDays: null,
      opened: attendance.opened ?? null,
      present: attendance.present ?? null,
      late: attendance.late ?? null,
      absent: attendance.absent ?? null,
      percent: attendance.percent ?? null,
      status: attendance.status || (attendance.percent == null ? 'Not available' : (Number(attendance.percent) >= 75 ? 'Satisfactory' : 'Needs review')),
    },
    development: card.development ? {
      ratings: card.development.ratings || {},
      teacherComment: card.development.teacherComment || '',
      settingsSnapshot: card.development.settingsSnapshot || null,
    } : null,
    developmentSettings: report.extras?.developmentSettings?.settings || {},
    promotionDetails: {
      status: promotionAvailable ? (card.promotionDecision || card.promotionRecommendation || null) : null,
      promotedToClass: promotionAvailable ? (card.promotedToClass || null) : null,
    },
    nextTerm: {
      begins: report.nextTermBegins || null,
      fees: report.extras?.fee?.amount ?? null,
      feeNote: report.extras?.fee?.note || '',
    },
    comments: {
      classTeacher: card.teacherComment || card.classTeacherComment || card.development?.teacherComment || '',
      principal: card.principalComment || '',
    },
    signatures: {
      classTeacherName: card.classTeacherName || '',
      classTeacherImage: card.classTeacherSignature || null,
      teacherName: card.headTeacherName || card.classTeacherName || '',
      teacherImage: card.headTeacherSignature || card.classTeacherSignature || card.teacherSignature || null,
      principalName: report.extras?.signature?.name || '',
      principalImage: report.extras?.signature?.image || null,
    },
    reportSettings,
    period: report.extras?.period || {},
    fees: { [report.class.level]: report.extras?.fee || {} },
    nextTermBegins: report.nextTermBegins || null,
    // Backward-compatible fields used by the current report renderer.
    classPosition: complete ? (card.position ?? 'Pending') : 'Pending',
    promotion: promotionAvailable ? (card.promotionDecision || card.promotionRecommendation || null) : null,
    classSize: report.students.length,
    learningAreas: /nursery|early years/i.test(report.class.level || '') ? subjects.map((subject,index)=>({id:subject.subjectId || 'learning-area-'+index,learningArea:subject.subject,grade:subject.grade,remark:subject.remark})) : [],
    teacherComment: card.teacherComment || card.classTeacherComment || card.development?.teacherComment || '',
    headTeacherComment: card.headTeacherComment || '',
    principalComment: card.principalComment || '',
    gradeKey,
  };
}
export async function buildBrowserReportPayload(classId, year, term) {
  const onlyApproved = await approvalRequired();
  const report = await buildClassReport(classId, year, term, {
    onlyApproved,
    withExtras: true,
  });
  assertSomethingApproved(report, onlyApproved);
  const school = await loadSchool(true);
  const gradingConfig = await getLevelGradingConfig(report.class.level);
  const meta = {
    school: {
      name: school?.schoolName || school?.shortName || 'School',
      address: school?.address || '',
      // Header logo is part of the fixed template; legacy showLogo is retained but ignored.
      logoUrl: school?.logo || null,
    },
    reportTitle: report.extras?.header?.title || 'STUDENT REPORT CARD',
    term: report.term,
    session: report.year,
    dateIssued: new Date().toLocaleDateString('en-CA', { timeZone:'Africa/Lagos' }),
    reportSettings: report.extras || {},
    gradingConfig: report.gradingConfig,
    pendingSubjects: report.pendingSubjects || [],
    gradeKey: gradeKeyForConfig(gradingConfig).map(item => ({
      range:item.range,
      grade:item.grade,
      label:item.remark,
    })),
    class: report.class,
    nextTermBegins: report.nextTermBegins || null,
  };
  const students = report.students.map(card => reportCardData(report,card,school));
  return { students, meta };
}

export async function attachReportVerificationUrls(students, { classId, year, term, schoolName, className, baseUrl }) {
  const origin = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
  const schoolId = currentTenantId();
  const issued = students.map(item => {
    const token = createReportVerificationToken();
    return { item, token, tokenHash: createHash('sha256').update(token).digest('hex') };
  });

  await transaction(async client => {
    // Serialize issuance for each student-period and enforce a lifetime cap.
    for (const { item } of issued) {
      const reportKey = [schoolId, item.student.id, classId, year, term].join(':');
      await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [reportKey]);
    }
    for (const { item } of issued) {
      const count = await client.query(
        `select count(*)::int as total from report_card_verification_tokens
          where school_id=$1 and student_id=$2 and class_id=$3 and academic_year=$4 and term=$5`,
        [schoolId, item.student.id, classId, year, term]
      );
      if (count.rows[0].total >= 100) {
        throw httpError(429, 'This report has reached the maximum of 100 verification links. Contact support before issuing another copy.');
      }
    }
    for (const { item, tokenHash } of issued) {
      await client.query(
        `insert into report_card_verification_tokens
          (school_id,student_id,class_id,academic_year,term,token_hash,school_name,student_name,class_name)
         values($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [schoolId,item.student.id,classId,year,term,tokenHash,schoolName,item.student.name||'Student',className]
      );
    }
  });

  for (const { item, token } of issued) item.verifyUrl = `${origin}/verify/${token}`;
}

// JSON-only report data for browser-side PDF generation. Class access is checked
// before the shared builder runs; the response contains no PDF bytes or renderer work.
router.get('/class/:classId/data', async (req, res) => {
  const { year, term } = periodSchema.parse({ ...req.query, year: req.query.session || req.query.year });
  if (!(await canViewClass(req.user, req.params.classId))) throw httpError(403, 'This is not one of your classes.');
  const payload = await buildBrowserReportPayload(req.params.classId, year, term);
  const offset = Math.max(0, Number.parseInt(req.query.offset || '0', 10) || 0);
  const limit = Math.min(50, Math.max(1, Number.parseInt(req.query.limit || '50', 10) || 50));
  const students = payload.students.slice(offset, offset + limit);
  if (req.query.verify === '1') {
    await attachReportVerificationUrls(students, {
      classId:req.params.classId, year, term,
      schoolName:payload.meta.school.name, className:payload.meta.class.name,
      baseUrl:config.frontendUrl || `${req.protocol}://${req.get('host')}`,
    });
  }
  res.json({
    students,
    meta: { ...payload.meta, totalStudents: payload.students.length, offset, limit, hasMore: offset + limit < payload.students.length },
  });
});

router.get('/student/:id/data', async (req, res) => {
  const { year, term } = periodSchema.parse({ ...req.query, year: req.query.session || req.query.year });
  const student = await queryOne('select id, class_id as "classId" from students where school_id=$1 and id=$2', [currentTenantId(), req.params.id]);
  if (!student) throw httpError(404, 'Student not found.');
  // Historical report cards may belong to a class the student has since left.
  // Honour the selected class, then let the period-specific report roster prove
  // whether this student actually belonged to it for the requested year/term.
  const classId = req.query.classId || student.classId;
  if (!(await canViewClass(req.user, classId))) throw httpError(403, 'This is not one of your classes.');
  const payload = await buildBrowserReportPayload(classId, year, term);
  const item = payload.students.find(row => row.student.id === req.params.id);
  if (!item) throw httpError(404, 'No report data exists for this student and academic period.');
  if (req.query.verify === '1') {
    await attachReportVerificationUrls([item], {
      classId, year, term,
      schoolName:payload.meta.school.name, className:payload.meta.class.name,
      baseUrl:config.frontendUrl || `${req.protocol}://${req.get('host')}`,
    });
  }
  res.json({ students:[item], meta:payload.meta });
});

// Report-card PDFs are generated by the browser from the JSON data endpoints above.

// Cumulative class broadsheet: combines all three terms in a session.
// Missing or unapproved term/subject results remain blank and are never
// treated as zero. Students and subjects are unioned across all terms.
// ---------------------------------------------------------------
router.get('/class/:classId/cumulative', async (req, res) => {
  const { year } = z.object({ year: z.string().min(4) }).parse(req.query);
  if (!(await canViewClass(req.user, req.params.classId))) {
    throw httpError(403, 'This is not one of your classes.');
  }

  const onlyApproved = await approvalRequired();
  const terms = ['First Term', 'Second Term', 'Third Term'];
  const reports = {};
  for (const term of terms) {
    reports[term] = await buildClassReport(req.params.classId, year, term, { onlyApproved });
  }

  const first = reports[terms[0]];
  const studentsById = new Map();
  const subjectsById = new Map();
  for (const term of terms) {
    const report = reports[term];
    for (const subject of report.expectedSubjects) subjectsById.set(subject.id, subject.name);
    for (const row of report.students) {
      if (!studentsById.has(row.student.id)) studentsById.set(row.student.id, { student: row.student, terms: {} });
      studentsById.get(row.student.id).terms[term] = row;
    }
  }

  const subjects = [...subjectsById.entries()]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const config = await getLevelGradingConfig(first.class.level);
  const students = [...studentsById.values()].sort((a, b) => a.student.name.localeCompare(b.student.name)).map((entry) => {
    const subjectResults = subjects.map((subject) => {
      const termScores = {};
      for (const term of terms) {
        const record = entry.terms[term]?.records.find((item) => item.subjectId === subject.id);
        termScores[term] = cumulativeScoreOrNull(record);
      }
      const available = terms.map((term) => termScores[term]).filter((value) => value !== null);
      return {
        subjectId: subject.id, subject: subject.name, terms: termScores,
        average: available.length === 3
          ? Math.round((available.reduce((sum, value) => sum + value, 0) / 3) * 100) / 100
          : null,
        complete: available.length === 3,
      };
    });

    const complete = subjectResults.length > 0 && subjectResults.every((subject) => subject.complete);
    const grandTotal = complete
      ? subjectResults.reduce((sum, subject) => sum + terms.reduce((n, term) => n + subject.terms[term], 0), 0)
      : null;
    const annualAverage = complete
      ? Math.round((grandTotal / (subjectResults.length * 3)) * 100) / 100
      : null;
    return {
      student: entry.student, subjects: subjectResults, grandTotal, annualAverage,
      ...(annualAverage === null ? {} : gradeForConfig(annualAverage, config)),
      complete,
      missingCount: subjectResults.reduce((count, subject) => count + terms.filter((term) => subject.terms[term] === null).length, 0),
    };
  });

  const ranked = students.filter((student) => student.complete && student.annualAverage !== null);
  const distinctHigher = (average) => [...new Set(ranked.filter((other) => other.annualAverage > average).map((other) => other.annualAverage))].length;
  students.forEach((student) => {
    student.position = student.complete && ranked.length > 1 ? 1 + distinctHigher(student.annualAverage) : null;
    student.of = ranked.length;
  });

  await logActivity(req.user, 'Cumulative broadsheet generated', `${first.class.name}, ${year}`);
  res.json({
    school: await loadSchool(), class: first.class, year, terms, subjects, students,
    approvalRequired: onlyApproved,
    summary: { students: students.length, complete: students.filter((s) => s.complete).length, incomplete: students.filter((s) => !s.complete).length },
  });
});


/**
 * Assemble the authenticated school's existing report-card data for the
 * Document Designer. Reuse the official report calculation and approval rules.
 */
export async function buildDocumentReportCardData({ classId, studentId, year, term }) {
  const onlyApproved = await approvalRequired();
  const report = await buildClassReport(classId, year, term, {
    onlyApproved,
    withExtras: true,
  });
  assertSomethingApproved(report, onlyApproved);

  const card = report.students.find((item) => item.student.id === studentId);
  if (!card) throw httpError(404, 'This student has no report for that class and period.');

  const school = await loadSchool(false);
  return mapReportCardToDocumentData({ school, report, card });
}


export default router;
