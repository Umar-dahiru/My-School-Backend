import { queryOne } from '../db.js';


/**
 * Admins can do everything.
 * Teachers must have an active assignment for the requested academic year.
 */
export async function canTeach(user, classId, subjectId, academicYear) {
  if (user.role === 'admin') {
    return true;
  }

  const assignment = await queryOne(
    `select 1
       from teacher_assignments
      where teacher_id = $1
        and class_id = $2
        and subject_id = $3
        and status = 'active'
        and ($4::text is null or academic_year = $4)`,
    [user.id, classId, subjectId, academicYear || null]
  );

  return Boolean(assignment);
}


/**
 * A teacher may view a class if they are its class teacher or have an active
 * subject assignment in that class. Admins may view every class.
 */
export async function canViewClass(user, classId) {
  if (user.role === 'admin') {
    return true;
  }

  const access = await queryOne(
    `select 1
       from classes c
      where c.id = $1
        and (
          c.class_teacher_id = $2
          or exists (
            select 1
              from teacher_assignments ta
             where ta.teacher_id = $2
               and ta.class_id = c.id
               and ta.status = 'active'
          )
        )`,
    [classId, user.id]
  );

  return Boolean(access);
}
