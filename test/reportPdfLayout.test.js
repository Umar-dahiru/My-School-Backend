import test from 'node:test';
import assert from 'node:assert/strict';
import PDFDocument from 'pdfkit';
import { PassThrough } from 'node:stream';
import drawClassic from '../src/pdf/templates/classic.js';
import { buildStudentReportData, streamTemplateReportPdf } from '../src/pdf/render.js';

const LAYOUT = {
  header: true,
  studentInfo: true,
  subjectResults: true,
  attendanceSummary: true,
  gradeKey: true,
  subjectSummary: true,
  classTeacherComment: true,
  principalComment: true,
  principalSignature: true,
};

function fixture(subjectCount, missingIndexes = [], studentName = 'Amina Yusuf') {
  const enrolledSubjects = Array.from({ length: subjectCount }, (_, index) => ({
    subjectId: 'subject-' + index,
    subject: 'Subject ' + (index + 1),
  }));
  const records = enrolledSubjects
    .filter((_, index) => !missingIndexes.includes(index))
    .map((subject, index) => ({
      subjectId: subject.subjectId,
      subject: subject.subject,
      ca1: 12,
      ca2: 13,
      ca3: 14,
      exam: 40 + (index % 10),
      total: 79 + (index % 10),
      grade: 'B',
      remark: 'Very Good',
    }));
  const card = {
    student: {
      id: 'student-1',
      name: studentName,
      admissionNo: 'NXT/0001',
      gender: 'Female',
    },
    enrolledSubjects,
    records,
    attendance: { opened: 60, present: 55, late: 2, absent: 3, percent: 95 },
    totalStudents: 42,
    position: 1,
    grade: 'B',
    teacherComment: '',
    principalComment: '',
  };
  const report = {
    class: { name: 'SS1B', level: 'Senior Secondary' },
    year: '2026/2027',
    term: 'First Term',
    students: [card],
    expectedSubjects: enrolledSubjects.map((item) => ({ id: item.subjectId, name: item.subject })),
    gradingConfig: null,
    extras: {
      header: { title: 'Student Report Card', showLogo: false },
      signature: { image: null },
      layout: LAYOUT,
    },
  };
  const school = { schoolName: 'Nextech School', address: 'Nigerian Yola', logo: null };
  return { school, report, card };
}

async function render(data) {
  const doc = new PDFDocument({
    size: 'A4',
    margin: 30,
    autoFirstPage: false,
    compress: false,
  });
  const chunks = [];
  const output = new Promise((resolve, reject) => {
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  doc.addPage({ size: 'A4', margin: 30 });
  drawClassic(doc, data, { layout: LAYOUT, density: 'comfortable' });
  doc.end();
  return output;
}

function pageCount(buffer) {
  return (buffer.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length;
}

test('14-subject report with three missing results counts only recorded scores and fits one page', async () => {
  const { school, report, card } = fixture(14, [1, 5, 10]);
  const data = buildStudentReportData(school, report, card);
  assert.equal(data.school.address, 'Nigerian Yola');
  assert.equal(data.summary.totalSubjects, 14);
  assert.equal(data.summary.withResults, 11);
  assert.equal(data.summary.passed + data.summary.failed, 11);
  assert.equal(data.summary.hasIncompleteResults, true);
  assert.equal(data.summary.overallTotal, 'Pending');
  assert.equal(data.summary.average, 'Pending');
  assert.equal(pageCount(await render(data)), 1);
});

test('10-subject and 15-subject reports fit on one A4 page', async () => {
  for (const count of [10, 15]) {
    const { school, report, card } = fixture(count);
    const data = buildStudentReportData(school, report, card);
    assert.equal(pageCount(await render(data)), 1, count + ' subjects should fit on one page');
  }
});

test('more than 15 subjects continue on a new page with a repeated table heading', async () => {
  const { school, report, card } = fixture(16);
  const data = buildStudentReportData(school, report, card);
  assert.equal(pageCount(await render(data)), 2);
});

test('long student name and empty comments render without clipping the report to another page', async () => {
  const longName = 'Amina Ibrahim Abdullahi Muhammad Bello Yusuf Ibrahim Abdullahi';
  const { school, report, card } = fixture(10, [], longName);
  card.teacherComment = '';
  card.principalComment = '';
  const data = buildStudentReportData(school, report, card);
  assert.equal(data.teacherComment, '');
  assert.equal(data.principalComment, '');
  assert.equal(pageCount(await render(data)), 1);
});

test('report data builder safely handles missing student records and attendance', () => {
  const data = buildStudentReportData(
    { schoolName: 'School', address: '' },
    { term: 'First Term', year: '2026/2027', class: { name: 'SS1B', level: 'Senior Secondary' }, students: [] },
    { student: { name: 'Test Student' }, enrolledSubjects: [{ subjectId: 's1', subject: 'Mathematics' }] },
  );
  assert.equal(data.subjects[0].total, null);
  assert.equal(data.summary.withResults, 0);
  assert.equal(data.summary.passed + data.summary.failed, 0);
  assert.equal(data.attendance.status, 'Not available');
});


test('42-student class PDF streams all pages and reports elapsed time and file size', async () => {
  const { school, report, card } = fixture(10);
  const cards = Array.from({ length: 42 }, (_, index) => ({
    ...card,
    student: {
      ...card.student,
      id: 'student-' + index,
      name: 'Student ' + String(index + 1).padStart(2, '0'),
    },
  }));
  report.students = cards;

  const response = new PassThrough();
  response.headers = {};
  response.setHeader = (name, value) => { response.headers[name] = value; };
  const chunks = [];
  const output = new Promise((resolve, reject) => {
    response.on('data', (chunk) => chunks.push(chunk));
    response.on('end', () => resolve(Buffer.concat(chunks)));
    response.on('error', reject);
  });

  const started = performance.now();
  streamTemplateReportPdf(response, {
    school,
    report,
    cards,
    template: 'classic',
    fileName: 'SS1B-First-Term-2026-2027',
  });
  const buffer = await output;
  const durationMs = Math.round(performance.now() - started);
  const pages = pageCount(buffer);

  console.info('Synthetic 42-student report PDF benchmark', {
    durationMs,
    fileSizeBytes: buffer.length,
    pages,
  });
  assert.equal(pages, 42);
  assert.ok(buffer.length > 1000);
  assert.equal(response.headers['X-Report-Card-Count'], '42');
});
