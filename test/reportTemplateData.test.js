import test from 'node:test';
import assert from 'node:assert/strict';
import { reportCardData } from '../src/routes/reports.js';

test('passed and failed counts partition subjects with numeric results', () => {
  const report = reportCardData(
    {class:{name:'JSS 1',level:'Junior'},students:[{}],nextTermBegins:null},
    {
      student:{id:'s1',name:'Ada',admissionNo:'A1'},
      enrolledSubjects:[{subjectId:'a',subject:'Maths'},{subjectId:'b',subject:'English'},{subjectId:'c',subject:'Science'}],
      records:[{subjectId:'a',total:72,ca1:10,grade:'B'},{subjectId:'b',total:35,grade:'F'},{subjectId:'c',total:null,grade:null}],
      average:null,position:null,attendance:null,
    },
    {schoolName:'School'}
  );
  assert.equal(report.summary.subjectsOffered,3);
  assert.equal(report.summary.subjectsWithResults,2);
  assert.equal(report.summary.passed,1);
  assert.equal(report.summary.failed,1);
  assert.equal(report.summary.passed + report.summary.failed, report.summary.subjectsWithResults);
  assert.equal(report.summary.overallTotal,'Pending');
  assert.equal(report.summary.average,'Pending');
  assert.equal(report.summary.totalScoreObtained,null);
  assert.equal(report.summary.totalPossibleScore,null);
  assert.equal(report.summary.classAverage,null);
  assert.equal(report.attendance.daysPresent,null);
  assert.equal(report.attendance.daysAbsent,null);
  assert.equal(report.attendance.totalSchoolDays,null);
  assert.ok(Array.isArray(report.grading.gradeKey));
  assert.equal(report.promotionDetails.status,null);
});
