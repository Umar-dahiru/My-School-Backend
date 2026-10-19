import { queryOne } from '../db.js';


/**
 * Admins can do everything.
 * Teachers can only work with classes and subjects assigned to them.
 */
export async function canTeach(user, classId, subjectId) {
  if (user.role === 'admin') {
    return true;
  }

  const assignment = await queryOne(
    `select 1
       from teacher_assignments
      where teacher_id = $1
        and class_id = $2
        and subject_id = $3
        and status = 'active'`,
    [user.id, classId, subjectId]
  );

  return Boolean(assignment);
}


export async function canViewClass(user, classId) {
  if (user.role === 'admin') {
    return true;
  }

  const assignment = await queryOne(
    `select 1
       from teacher_assignments
      where teacher_id = $1
        and class_id = $2
        and status = 'active'`,
    [user.id, classId]
  );

  return Boolean(assignment);
}
