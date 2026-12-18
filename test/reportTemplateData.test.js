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
});
