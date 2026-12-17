import 'dotenv/config';
import { randomUUID } from 'crypto';
import { pathToFileURL } from 'url';
import bcrypt from 'bcryptjs';
import { pool, transaction } from '../db.js';
import { config } from '../config.js';
import { currentSessionYear } from '../utils/session.js';
import { assertDemoSeedAllowed } from '../utils/demoSafety.js';


// ---------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------
const randomInt = (max) => Math.floor(Math.random() * max);
const pick = (list) => list[randomInt(list.length)];
const pad = (number, length = 3) => String(number).padStart(length, '0');


/**
 * Insert many rows in one query using PostgreSQL's unnest().
 * Much faster than inserting rows one by one.
 *
 *   bulkInsert(client, 'classes', ['id', 'name'], ['uuid', 'text'], rows)
 */
function bulkInsert(client, table, columns, types, rows) {
  if (rows.length === 0) {
    return null;
  }

  const placeholders = types.map((type, index) => `$${index + 1}::${type}[]`).join(', ');
  const columnArrays = columns.map((_, index) => rows.map((row) => row[index]));

  return client.query(
    `insert into ${table} (${columns.join(', ')}) select * from unnest(${placeholders})`,
    columnArrays
  );
}


// ---------------------------------------------------------------
// Name lists (Nigerian school context)
// ---------------------------------------------------------------
const MALE_NAMES = [
  'Ibrahim', 'Abdullahi', 'Muhammad', 'Umar', 'Usman', 'Yusuf', 'Aliyu', 'Sani', 'Bashir', 'Hassan',
  'Hussain', 'Idris', 'Suleiman', 'Abubakar', 'Isa', 'Musa', 'Yahaya', 'Salisu', 'Kabiru', 'Nasir',
];

const FEMALE_NAMES = [
  'Aisha', 'Fatima', 'Maryam', 'Zainab', 'Khadija', 'Hauwa', 'Amina', 'Hadiza', 'Rukayya', 'Halima',
  'Safiya', 'Zubaida', 'Nafisa', 'Balkisu', 'Jamila', 'Hafsat', 'Rabi', 'Samira', 'Habiba', 'Asiya',
];

const FAMILY_NAMES = [
  'Dahiru', 'Bello', 'Mohammed', 'Abdullahi', 'Yakubu', 'Garba', 'Lawal', 'Danjuma', 'Adamu', 'Jibrin',
  'Shehu', 'Mustapha', 'Aminu', 'Ahmad', 'Tijjani', 'Gambo', 'Abba', 'Buba', 'Ribadu', 'Gidado',
];

// Format: name | code | levels (N = Nursery, P = Primary, J = JSS, S = SSS)
const SUBJECT_LIST = [
  'Mathematics|MTH|NPJS',
  'English Language|ENG|NPJS',
  'Basic Science and Technology|BST|PJ',
  'Social Studies|SST|PJ',
  'Computer Studies|CMP|PJS',
  'Civic Education|CVE|PJS',
  'Islamic Studies|ISS|NPJS',
  'Agricultural Science|AGR|JS',
  'Physical Education|PHE|NPJ',
  'Home Economics|HEC|PJ',
  'Business Studies|BUS|J',
  'French|FRN|PJS',
  'Literature in English|LIT|S',
  'Biology|BIO|S',
  'Chemistry|CHM|S',
  'Physics|PHY|S',
  'Economics|ECO|S',
  'Government|GOV|S',
  'Geography|GEO|S',
  'Accounting|ACC|S',
  'Commerce|COM|S',
  'Further Mathematics|FMT|S',
  'Technical Drawing|TDR|S',
  'Data Processing|DPR|S',
];

const LEVEL_NAMES = { N: 'Nursery', P: 'Primary', J: 'JSS', S: 'SSS' };


// ---------------------------------------------------------------
// Main seed function. Runs inside a transaction.
// ---------------------------------------------------------------
export async function seedDatabase(client) {
  const tenantSchema = await client.query("select to_regclass('public.schools') is not null as present");
  assertDemoSeedAllowed({
    isProduction: config.isProduction,
    allowDemoReset: config.allowDemoReset,
    tenantSchemaPresent: tenantSchema.rows[0].present,
  });
  const thisYear = new Date().getFullYear();
  const session = currentSessionYear();

  // Start from a clean slate
  await client.query(`
    truncate activity_logs, assessments, teacher_assignments, class_subjects,
             students, subjects, classes, users, settings
    restart identity cascade
  `);

  await client.query(
    `insert into settings (id, school_name, short_name, address, academic_year, current_term, principal, admission_prefix)
     values (1, 'SmartSchool', 'SmartSchool',
             '', $1, 'First Term', 'The Principal', $2)`,
    [session, `${session}/`]
  );


  // ---------- Users: 1 admin + 15 teachers ----------
  const adminHash = await bcrypt.hash('admin123', 10);
  const teacherHash = await bcrypt.hash(config.defaultTeacherPassword, 10);

  const admin = { id: randomUUID(), name: 'School Administrator' };

  const teachers = Array.from({ length: 15 }, (_, index) => {
    const isMale = index % 3 !== 0;

    return {
      id: randomUUID(),
      name: `${isMale ? pick(MALE_NAMES) : pick(FEMALE_NAMES)} ${FAMILY_NAMES[index]}`,
      email: `teacher${index + 1}@smartschool.test`,
      gender: isMale ? 'Male' : 'Female',
    };
  });

  const userRows = [
    [admin.id, 'admin', admin.name, 'admin@smartschool.test', adminHash, '08030000000', 'Male', null, null, 'active'],
    ...teachers.map((teacher) => [
      teacher.id,
      'teacher',
      teacher.name,
      teacher.email,
      teacherHash,
      `0803${pad(randomInt(1e7), 7)}`,
      teacher.gender,
      pick(['B.Ed', 'B.Sc.Ed', 'NCE', 'M.Ed', 'B.A.Ed']),
      `${2015 + randomInt(10)}-0${1 + randomInt(9)}-1${randomInt(9)}`,
      'active',
    ]),
  ];

  await bulkInsert(
    client,
    'users',
    ['id', 'role', 'name', 'email', 'password_hash', 'phone', 'gender', 'qualification', 'employment_date', 'status'],
    ['uuid', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'date', 'text'],
    userRows
  );


  // ---------- Subjects ----------
  const subjects = SUBJECT_LIST.map((line) => {
    const [name, code, levelLetters] = line.split('|');

    return {
      id: randomUUID(),
      name,
      code,
      levels: [...levelLetters].map((letter) => LEVEL_NAMES[letter]),
    };
  });

  for (const subject of subjects) {
    await client.query(
      'insert into subjects (id, name, code, description, levels) values ($1, $2, $3, $4, $5)',
      [subject.id, subject.name, subject.code, `${subject.name} curriculum`, subject.levels]
    );
  }


  // ---------- Classes ----------
  const classes = [];

  function addClass(name, level) {
    classes.push({
      id: randomUUID(),
      name,
      level,
      classTeacherId: teachers[classes.length % teachers.length].id,
    });
  }

  [1, 2, 3].forEach((number) => addClass(`Nursery ${number}`, 'Nursery'));

  for (const [level, years] of [['Primary', 6], ['JSS', 3], ['SSS', 3]]) {
    for (let year = 1; year <= years; year += 1) {
      for (const section of ['A', 'B', 'C']) {
        addClass(`${level} ${year}${section}`, level);
      }
    }
  }

  await bulkInsert(
    client,
    'classes',
    ['id', 'name', 'level', 'class_teacher_id'],
    ['uuid', 'text', 'text', 'uuid'],
    classes.map((c) => [c.id, c.name, c.level, c.classTeacherId])
  );


  // ---------- Students (1,000) ----------
  const youngestAge = { Nursery: 2, Primary: 5, JSS: 11, SSS: 14 };
  const students = [];

  for (let index = 0; index < 1000; index += 1) {
    const classRow = classes[index % classes.length];
    const gradeNumber = Number(classRow.name.match(/\d/)[0]);
    const age = youngestAge[classRow.level] + gradeNumber + randomInt(2);
    const isMale = Math.random() < 0.5;
    const firstName = isMale ? pick(MALE_NAMES) : pick(FEMALE_NAMES);
    const lastName = pick(FAMILY_NAMES);

    students.push({
      id: randomUUID(),
      classId: classRow.id,
      level: classRow.level,
      row: [
        null, // id (filled in below)
        `${session}/${pad(index + 1, 4)}`, // admission number
        `${firstName} ${lastName}`, // full name
        isMale ? 'Male' : 'Female',
        `${thisYear - age}-${pad(1 + randomInt(12), 2)}-${pad(1 + randomInt(28), 2)}`,
        classRow.id,
        `${pick(MALE_NAMES)} ${lastName}`,
        `0${pick([803, 806, 810, 813, 816, 703, 706, 802])}${pad(randomInt(1e7), 7)}`,
        `${thisYear - 1 - randomInt(4)}-09-${pad(1 + randomInt(25), 2)}`,
        Math.random() < 0.97 ? 'Active' : 'Inactive',
      ],
    });

    students[index].row[0] = students[index].id;
  }

  await bulkInsert(
    client,
    'students',
    [
      'id', 'admission_no', 'full_name', 'gender', 'dob',
      'class_id', 'guardian_name', 'guardian_phone', 'admission_date', 'status',
    ],
    ['uuid', 'text', 'text', 'text', 'date', 'uuid', 'text', 'text', 'date', 'text'],
    students.map((student) => student.row)
  );


  // ---------- Teacher assignments + class subjects ----------
  // Each class gets up to six subjects that suit its level.
  const subjectsForLevel = (level) =>
    subjects.filter((subject) => subject.levels.includes(level)).slice(0, 6);

  const assignmentRows = [];
  const classSubjectRows = [];
  const teacherFor = {}; // "classId+subjectId" -> teacherId

  classes.forEach((classRow, classIndex) => {
    subjectsForLevel(classRow.level).forEach((subject, subjectIndex) => {
      const teacher = teachers[(classIndex + subjectIndex) % teachers.length];

      teacherFor[classRow.id + subject.id] = teacher.id;
      assignmentRows.push([randomUUID(), teacher.id, classRow.id, subject.id, session]);
      classSubjectRows.push([classRow.id, subject.id]);
    });
  });

  await bulkInsert(
    client,
    'teacher_assignments',
    ['id', 'teacher_id', 'class_id', 'subject_id', 'academic_year'],
    ['uuid', 'uuid', 'uuid', 'uuid', 'text'],
    assignmentRows
  );

  await bulkInsert(
    client,
    'class_subjects',
    ['class_id', 'subject_id'],
    ['uuid', 'uuid'],
    classSubjectRows
  );


  // ---------- Sample assessments (First Term) ----------
  // Each student gets an "ability" so scores look realistic.
  // About 5% of scores are left out on purpose to show missing-data review.
  const score = (max, ability) => {
    const value = Math.round(max * (ability + (Math.random() - 0.5) * 0.25));

    return Math.max(0, Math.min(max, value));
  };

  const assessmentRows = [];

  for (const student of students) {
    const ability = 0.45 + Math.random() * 0.5;

    for (const subject of subjectsForLevel(student.level)) {
      if (Math.random() < 0.05) {
        continue;
      }

      assessmentRows.push([
        randomUUID(),
        student.id,
        student.classId,
        subject.id,
        teacherFor[student.classId + subject.id],
        session,
        'First Term',
        score(10, ability),
        score(10, ability),
        score(10, ability),
        score(70, ability),
      ]);
    }
  }

  await bulkInsert(
    client,
    'assessments',
    ['id', 'student_id', 'class_id', 'subject_id', 'teacher_id', 'academic_year', 'term', 'ca1', 'ca2', 'ca3', 'exam'],
    ['uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'text', 'text', 'smallint', 'smallint', 'smallint', 'smallint'],
    assessmentRows
  );

  // The demo scores count as approved, so report cards show them.
  await client.query(
    `insert into assessment_sheets (class_id, subject_id, academic_year, term, status, reviewed_at)
     select distinct class_id, subject_id, academic_year, term, 'approved', now()
       from assessments`
  );

  await client.query(
    `insert into activity_logs (user_id, user_name, role, action, details)
     values ($1, $2, 'admin', 'Demo database reset', 'Initial seed')`,
    [admin.id, admin.name]
  );

  return { students: students.length, assessments: assessmentRows.length };
}


export async function resetDemoData() {
  assertDemoSeedAllowed({ isProduction: config.isProduction, allowDemoReset: config.allowDemoReset });
  const tenantSchema = await pool.query("select to_regclass('public.schools') is not null as present");
  assertDemoSeedAllowed({
    isProduction: config.isProduction,
    allowDemoReset: config.allowDemoReset,
    tenantSchemaPresent: tenantSchema.rows[0].present,
  });
  return transaction(seedDatabase);
}


// ---------------------------------------------------------------
// Run directly with: npm run seed
// ---------------------------------------------------------------
const isRunDirectly = import.meta.url === pathToFileURL(process.argv[1] || '').href;

if (isRunDirectly) {
  resetDemoData()
    .then((summary) => {
      console.log('Seed complete:', summary);
      console.log('Admin login:   admin@smartschool.test / admin123');
      console.log(`Teacher login: teacher1@smartschool.test (to teacher15) / ${config.defaultTeacherPassword}`);
    })
    .catch((error) => {
      console.error('Seed failed:', error.message);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
