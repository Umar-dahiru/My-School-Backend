import test from 'node:test';
import assert from 'node:assert/strict';
import { templateSchema, CLASSIC_TEMPLATE } from '../src/routes/reportTemplates.js';
import { reportCardData } from '../src/routes/reports.js';

test('Classic template satisfies the server schema', () => {
  assert.equal(templateSchema.safeParse(CLASSIC_TEMPLATE).success, true);
});

test('template schema rejects unknown block types and fields', () => {
  const badType = structuredClone(CLASSIC_TEMPLATE);
  badType.sections.push({id:'bad',type:'script',visible:true});
  assert.equal(templateSchema.safeParse(badType).success, false);
  const badField = structuredClone(CLASSIC_TEMPLATE);
  badField.sections[1].fields.push('javascript');
  assert.equal(templateSchema.safeParse(badField).success, false);
});

test('template schema prevents hiding locked identity and result columns', () => {
  const hiddenIdentity = structuredClone(CLASSIC_TEMPLATE);
  hiddenIdentity.sections[1].visible = false;
  assert.equal(templateSchema.safeParse(hiddenIdentity).success, false);
  const removedGrade = structuredClone(CLASSIC_TEMPLATE);
  removedGrade.sections[2].columns = removedGrade.sections[2].columns.filter(column => column.id !== 'grade');
  assert.equal(templateSchema.safeParse(removedGrade).success, false);
});

test('template schema rejects oversized or HTML custom text', () => {
  const longText = structuredClone(CLASSIC_TEMPLATE);
  longText.sections.push({id:'note',type:'text',visible:true,options:{text:'x'.repeat(501)}});
  assert.equal(templateSchema.safeParse(longText).success, false);
  const htmlText = structuredClone(CLASSIC_TEMPLATE);
  htmlText.sections.push({id:'note',type:'text',visible:true,options:{text:'<script>alert(1)</script>'}});
  assert.equal(templateSchema.safeParse(htmlText).success, false);
});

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
