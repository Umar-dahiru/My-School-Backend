import test from 'node:test';
import assert from 'node:assert/strict';
import { reportCardSettingsSchema } from './reportSettings.js';

const valid={
  version:1,
  designByLevel:{nursery:'nursery-ratings',primary:'classic-green',jss:'classic-green',sss:'classic-green'},
  look:{accent:'#2f7a5f',textSize:'normal'},
  show:{photo:true,verificationQr:false,stamp:false,watermark:false,pageBorder:false,attendance:true,resultSummary:true,gradeKey:true,schoolSummary:true,affective:false,psychomotor:false,comments:true,nextTermAndFees:true,position:true,promotion:true,classSize:true,classAverage:true,subjectPosition:true,remarkColumn:true,ca3Column:true},
  footerText:'',
};

test('fixed report settings accept the four supported school levels',()=>{
  assert.equal(reportCardSettingsSchema.safeParse(valid).success,true);
});
test('fixed report settings reject a design not supported for the selected level',()=>{
  const result=reportCardSettingsSchema.safeParse({...valid,designByLevel:{...valid.designByLevel,nursery:'modern-banner'}});
  assert.equal(result.success,false);
  assert.match(result.error.issues[0].message,/available for this school section/i);
});
test('fixed report settings reject invalid accents and oversized footer text',()=>{
  assert.equal(reportCardSettingsSchema.safeParse({...valid,look:{...valid.look,accent:'green'}}).success,false);
  assert.equal(reportCardSettingsSchema.safeParse({...valid,footerText:'x'.repeat(81)}).success,false);
});
test('locked report sections and non-boolean toggles are rejected',()=>{
  assert.equal(reportCardSettingsSchema.safeParse({...valid,show:{...valid.show,schoolHeading:false}}).success,false);
  assert.equal(reportCardSettingsSchema.safeParse({...valid,show:{...valid.show,attendance:'yes'}}).success,false);
});

test('fixed report settings accept common aliases for school-level names',()=>{
  const alias={...valid,designByLevel:{early_years:'nursery-ratings',elementary:'classic-green',junior_secondary:'modern-banner',senior_secondary:'nigerian-dense'}};
  assert.equal(reportCardSettingsSchema.safeParse(alias).success,true);
});
test('fixed report settings reject nursery-only designs for secondary levels',()=>{
  const alias={...valid,designByLevel:{...valid.designByLevel,jss:'nursery-ratings'}};
  assert.equal(reportCardSettingsSchema.safeParse(alias).success,false);
});


test('all four approved Step 6 sample templates are selectable for each school section',()=>{
  const sampleIds=['classic-green-sample','classic-blue-sample','coming-kings-original-sample','citadel-original-sample'];
  for(const designId of sampleIds){
    for(const level of ['nursery','primary','jss','sss']){
      const designByLevel={...valid.designByLevel,[level]:designId};
      assert.equal(reportCardSettingsSchema.safeParse({...valid,designByLevel}).success,true,designId+' should be allowed for '+level);
    }
  }
});
