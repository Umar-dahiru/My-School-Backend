import test from 'node:test';
import assert from 'node:assert/strict';
import { mapReportCardToDocumentData } from '../src/utils/documentReportCardData.js';

test('report-card mapper exposes only approved document bindings from the official report result', () => {
  const data = mapReportCardToDocumentData({
    school: { schoolName: 'Nextech School', address: 'Yola', principal: 'Principal' },
    report: {
      class: { name: 'Primary 5', level: 'Primary', classTeacherName: 'Class Teacher' },
      year: '2026/2027',
      term: 'First Term',
      extras: {
        header: { phone: '08000000000' },
        signature: { name: 'Mrs Principal' },
      },
    },
    card: {
      student: { name: 'Amina Yusuf', admissionNo: 'NXT/0042' },
      headTeacherName: 'Head Teacher',
      headTeacherComment: 'Excellent effort.',
      promotionDecision: 'Promoted',
      attendance: { opened: 61, present: 58, absent: 2, late: 1 },
      development: { ratings: { affective: { punctuality: 4 } } },
      records: [{
        subject: 'Mathematics', ca1: 14, ca2: 13, ca3: 14, exam: 52,
        total: 93, grade: 'A', remark: 'Excellent',
      }],
    },
  });

  assert.equal(data.school.name, 'Nextech School');
  assert.equal(data.school.phone, '08000000000');
  assert.equal(data.student.admissionNumber, 'NXT/0042');
  assert.equal(data.academic.term, 'First Term');
  assert.equal(data.attendance.totalDays, 61);
  assert.equal(data.report.overallComment, 'Excellent effort.');
  assert.equal(data.principal.name, 'Mrs Principal');
  assert.equal(data.development.punctuality, 4);
  assert.deepEqual(data.results.subjects[0].subject, {
    name: 'Mathematics', ca1: 14, ca2: 13, ca3: 14, exam: 52,
    total: 93, grade: 'A', remark: 'Excellent',
  });
});

test('report-card mapper rejects incomplete report input', () => {
  assert.throws(
    () => mapReportCardToDocumentData({ school: {}, report: {}, card: {} }),
    /complete school, report, and student card/
  );
});
