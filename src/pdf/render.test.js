import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { buildStudentReportData, streamTemplateReportPdf } from './render.js';
import templates from './templates/index.js';

const gradingConfig = {
  caCount: 3,
  grades: [
    { min: 80, grade: 'A', remark: 'Excellent' },
    { min: 70, grade: 'B', remark: 'Very Good' },
    { min: 60, grade: 'C', remark: 'Good' },
    { min: 50, grade: 'D', remark: 'Credit' },
    { min: 40, grade: 'E', remark: 'Pass' },
    { min: 0, grade: 'F', remark: 'Fail' }
  ]
};

function fixture(subjectCount = 12, incomplete = false) {
  const enrolledSubjects = Array.from({ length: subjectCount }, (_, index) => ({
    subjectId: `subject-${index}`,
    subject: index === 4 ? 'Geography' : `Subject ${index + 1}`
  }));
  const records = enrolledSubjects.map((subject, index) => ({
    subjectId: subject.subjectId,
    subject: subject.subject,
    ca1: 10, ca2: 10, ca3: 10, exam: 50,
    total: incomplete && index === 4 ? null : 80,
    grade: 'A', remark: 'Excellent'
  }));
  return {
    student: { id: 'student-1', name: 'A very long student name that should remain within the particulars cell without overlapping adjacent columns', admissionNo: 'ICA-0001', gender: 'Female' },
    totalStudents: 42, enrolledSubjects, records, subjectsCount: subjectCount,
    missing: incomplete ? ['Geography'] : [], average: incomplete ? null : 80,
    total: incomplete ? null : subjectCount * 80, grade: incomplete ? null : 'A',
    position: incomplete ? null : 1, rankingStatus: incomplete ? 'Pending' : 'Ranked',
    attendance: { opened: 180, present: 170, late: 2, absent: 8, percent: 95, status: 'Satisfactory' },
    teacherComment: 'Good progress.', headTeacherComment: 'Excellent effort.',
    headTeacherSignature: null
  };
}

const school = { schoolName: 'Ibnu Abbas Center for Arabic and Islamic Education Yola', address: 'Yola, Adamawa State', logo: null };
const report = {
  class: { name: 'SS1B', level: 'Secondary' },
  term: 'First Term', year: '2026/2027',
  gradingConfig, extras: { signature: { image: null } }
};

test('normalizes each enrolled subject, including a blank Geography result', () => {
  const card = fixture(12, true);
  const data = buildStudentReportData(school, report, card);
  assert.equal(data.subjects.length, 12);
  assert.equal(data.subjects[4].subject, 'Geography');
  assert.equal(data.subjects[4].total, null);
  assert.equal(data.summary.totalSubjects, 12);
  assert.equal(data.summary.passed, 11);
  assert.equal(data.summary.failed, 0);
  assert.equal(data.summary.overallTotal, 'Pending — incomplete results');
  assert.equal(data.summary.average, 'Pending — incomplete results');
  assert.equal(data.summary.grade, 'Pending — incomplete results');
  assert.equal(data.summary.position, 'Pending — incomplete results');
});

test('uses the student subject count and computes complete result summaries', () => {
  for (const count of [10, 11, 12]) {
    const data = buildStudentReportData(school, report, fixture(count, false));
    assert.equal(data.summary.totalSubjects, count);
    assert.equal(data.summary.passed, count);
    assert.equal(data.summary.failed, 0);
    assert.equal(data.summary.overallTotal, count * 80);
    assert.equal(data.summary.average, '80.0');
  }
});

test('uses the explicit 40-point pass threshold', () => {
  const card = fixture(2, false);
  card.records[0].total = 39;
  card.records[1].total = 40;
  const data = buildStudentReportData(school, report, card);
  assert.equal(data.summary.passed, 1);
  assert.equal(data.summary.failed, 1);
});

test('renders a 42-student class as 42 A4 pages without a blank trailing page', async () => {
  const sink = new PassThrough();
  const headers = {};
  sink.setHeader = (name, value) => { headers[name] = value; };
  const chunks = [];
  sink.on('data', chunk => chunks.push(chunk));
  const ended = new Promise((resolve, reject) => { sink.once('end', resolve); sink.once('error', reject); });
  const cards = Array.from({ length: 42 }, (_, index) => ({
    ...fixture(12, false),
    student: { ...fixture(12, false).student, id: `student-${index}`, name: `Student ${index + 1}` }
  }));
  streamTemplateReportPdf(sink, { school, report, cards, template: 'classic', fileName: 'SS1B-First-Term-2026-2027' });
  await ended;
  const pdf = Buffer.concat(chunks).toString('latin1');
  const pageCount = (pdf.match(/\/Type\s*\/Page\b/g) || []).length;
  assert.equal(headers['Content-Type'], 'application/pdf');
  assert.match(headers['Content-Disposition'], /inline; filename="SS1B-First-Term-2026-2027\.pdf"/);
  assert.equal(pageCount, 42);
  assert.ok(pdf.startsWith('%PDF-'));
});

test('rejects an unknown template before streaming', () => {
  const sink = new PassThrough();
  sink.setHeader = () => {};
  assert.throws(() => streamTemplateReportPdf(sink, {
    school, report, cards: [fixture()], template: '../classic', fileName: 'invalid'
  }), /Unknown report-card template/);
});


test('registers and renders all seven section-configurable report templates', async () => {
  assert.deepEqual(Object.keys(templates).sort(), [
    'classic', 'compact', 'heritage', 'ledger', 'minimal', 'modern', 'nursery'
  ]);
  for (const template of Object.keys(templates)) {
    const sink = new PassThrough();
    sink.setHeader = () => {};
    const chunks = [];
    sink.on('data', chunk => chunks.push(chunk));
    const ended = new Promise((resolve, reject) => { sink.once('end', resolve); sink.once('error', reject); });
    streamTemplateReportPdf(sink, {
      school, report: { ...report, extras: { signature: { image: null }, layout: { template, density: 'comfortable' } } },
      cards: [fixture(10, false)], template, fileName: template
    });
    await ended;
    assert.ok(Buffer.concat(chunks).toString('latin1').startsWith('%PDF-'), template);
  }
});
