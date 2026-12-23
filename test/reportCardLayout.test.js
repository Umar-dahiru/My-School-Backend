import test from 'node:test';
import assert from 'node:assert/strict';
import { reportCardSettingsSchema } from '../src/routes/reportSettings.js';

const settings={
  version:1,
  designByLevel:{nursery:'nursery-ratings',primary:'classic-green',jss:'modern-banner',sss:'nigerian-dense'},
  look:{accent:'#2f7a5f',textSize:'normal'},
  show:{photo:true,verificationQr:false,verificationPhoto:false,stamp:false,watermark:false,pageBorder:false,attendance:true,resultSummary:true,gradeKey:true,schoolSummary:true,affective:true,psychomotor:true,comments:true,nextTermAndFees:true,position:true,promotion:true,classSize:true,classAverage:true,subjectPosition:true,remarkColumn:true,ca3Column:true},
  footerText:'',
};

test('fixed report-card settings accept a registered design per school level',()=>{
  assert.deepEqual(reportCardSettingsSchema.parse(settings),settings);
});

test('fixed report-card settings reject unsupported designs for a school level',()=>{
  assert.throws(()=>reportCardSettingsSchema.parse({...settings,designByLevel:{...settings.designByLevel,nursery:'modern-banner'}}));
  assert.throws(()=>reportCardSettingsSchema.parse({...settings,designByLevel:{...settings.designByLevel,jss:'unknown-design'}}));
});

test('fixed report-card settings validate appearance and fixed visibility switches',()=>{
  assert.throws(()=>reportCardSettingsSchema.parse({...settings,look:{...settings.look,accent:'green'}}));
  assert.throws(()=>reportCardSettingsSchema.parse({...settings,show:{...settings.show,attendance:'yes'}}));
  assert.throws(()=>reportCardSettingsSchema.parse({...settings,show:{...settings.show,customSection:true}}));
});
