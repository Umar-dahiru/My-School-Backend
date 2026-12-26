import { queryOne } from '../db.js';

function requireSchool(user) {
  if (!user?.schoolId) throw new Error('School context is required for academic access checks.');
}

/**
 * School administrators can manage academic records in their own school.
 * Teachers are restricted to active assignments within that same school.
 */
export async function canTeach(user, classId, subjectId) {
  requireSchool(user);
  if (user.membershipRole === 'school_admin' || user.role === 'admin' || user.role === 'academic_coordinator') return true;

  const assignment = await queryOne(
    `select 1
       from teacher_assignments
      where school_id = $1
        and teacher_id = $2
        and class_id = $3
        and subject_id = $4
        and status = 'active'`,
    [user.schoolId, user.id, classId, subjectId]
  );

  return Boolean(assignment);
}

export async function canViewClass(user, classId) {
  requireSchool(user);
  if (user.membershipRole === 'school_admin' || user.role === 'admin' || user.role === 'academic_coordinator') return true;

  const assignment = await queryOne(
    `select 1
       from teacher_assignments
      where school_id = $1
        and teacher_id = $2
        and class_id = $3
        and status = 'active'`,
    [user.schoolId, user.id, classId]
  );

  return Boolean(assignment);
}
