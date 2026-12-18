import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction, currentTenantId } from '../db.js';
import { adminOnly } from '../middleware/auth.js';
import { httpError } from '../middleware/errors.js';

const router = Router();
const FIELD_IDS = [
  'name','admissionNo','gender','class','level','position','promotion','classSize','photo','nextTermBegins','dateIssued','headTeacherComment','teacherSignature','principalSignature',
  'no','subject','ca1','ca2','ca3','exam','total','grade','remark','classAverage','subjectPosition','teacherInitials','highest','lowest',
  'opened','present','late','absent','percent','status',
  'passed','failed','subjectsOffered','subjectsWithResults','average','teacherComment','principalComment',
];
const BLOCK_TYPES = ['header','infoGrid','table','keyValue','gradeKey','comments','footer','text','spacer'];
const sectionSchema = z.object({
  id: z.string().min(1).max(60),
  type: z.enum(BLOCK_TYPES),
  visible: z.boolean().default(true),
  locked: z.boolean().optional(),
  title: z.string().max(120).optional(),
  fields: z.array(z.enum(FIELD_IDS)).max(30).optional(),
  columns: z.array(z.object({ id: z.enum(FIELD_IDS), required: z.boolean().optional(), weight: z.number().positive().max(100).optional() }).strict()).max(20).optional(),
  options: z.record(z.union([z.string().max(500), z.number(), z.boolean(), z.null()])).optional(),
}).strict();
async function validateLevel(level, schoolId = currentTenantId()) {
  if (level == null || level === '') return null;
  const active = await queryOne(
    "select name from school_sections where school_id=$1 and name=$2 and status='active'",
    [schoolId, level],
  );
  if (!active) throw httpError(400, 'Choose an active class level configured in Class management.');
  return active.name;
}

export const templateSchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1).max(80),
  version: z.number().int().positive().optional(),
  level: z.string().trim().max(60).nullable().optional(),
  page: z.object({ size: z.literal('A4'), margin: z.number().min(24).max(30), baseFont: z.union([z.literal(9), z.literal(10), z.literal(11)]), fontFamily: z.enum(['Helvetica','Times-Roman']) }).strict(),
  designId: z.enum(['classic-green','modern-banner','nursery-ratings','nigerian-dense']).default('classic-green'),
  features: z.object({ showPhoto:z.boolean().optional(), showPhotoPlaceholder:z.boolean().optional(), showQR:z.boolean().optional(), showStamp:z.boolean().optional(), showWatermark:z.boolean().optional(), showPageBorder:z.boolean().optional() }).strict().optional(),
  theme: z.object({ accent: z.string().regex(/^#[0-9a-fA-F]{6}$/), accent2:z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(), headerFill: z.string().regex(/^#[0-9a-fA-F]{6}$/), zebra:z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(), border: z.string().regex(/^#[0-9a-fA-F]{6}$/), ink: z.string().regex(/^#[0-9a-fA-F]{6}$/), muted: z.string().regex(/^#[0-9a-fA-F]{6}$/), pageBg:z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(), radius:z.number().min(0).max(16).optional(), density:z.enum(['normal','compact']).optional() }).strict(),
  sections: z.array(z.union([
    sectionSchema,
    z.object({ id: z.string().min(1).max(60), type: z.literal('row'), visible: z.boolean().default(true), children: z.array(sectionSchema).min(1).max(3) }).strict(),
  ])).min(1).max(25),
}).strict().superRefine((value, ctx) => {
  const flat = value.sections.flatMap(item => item.type === 'row'
    ? (item.children || []).map(child => ({ ...child, visible: item.visible === false ? false : child.visible }))
    : [item]);
  if (flat.length > 25) {
    ctx.addIssue({ code:'custom', path:['sections'], message:'A template cannot contain more than 25 sections, including row children.' });
  }
  const ids = value.sections.flatMap(item => item.type === 'row' ? [item.id, ...(item.children || []).map(child => child.id)] : [item.id]);
  if (new Set(ids).size !== ids.length) {
    ctx.addIssue({ code:'custom', path:['sections'], message:'Every section must have a unique ID.' });
  }
  const identity = flat.find(section => section.type === 'infoGrid'
    && (section.fields || []).includes('name')
    && (section.fields || []).includes('admissionNo'));
  if (!identity || !identity.visible || !identity.locked) {
    ctx.addIssue({ code:'custom', path:['sections'], message:'Student name and admission number must remain in a locked, visible section.' });
  }
  const results = flat.some(section => section.type === 'table' && section.visible && section.locked
    && ['subject','total','grade'].every(field => (section.columns || []).some(column => column.id === field)));
  if (!results) {
    ctx.addIssue({ code:'custom', path:['sections'], message:'The results table must remain locked and include Subject, Total and Grade.' });
  }
  const authoredText = [
    value.name,
    ...flat.flatMap(section => [section.title || '', ...Object.values(section.options || {}).filter(item => typeof item === 'string')]),
  ];
  if (authoredText.some(item => /<\/?[a-z][^>]*>|javascript:|<script/i.test(item))) {
    ctx.addIssue({ code:'custom', path:['sections'], message:'Template names, titles and custom text cannot contain HTML or scripts.' });
  }
});

export const CLASSIC_TEMPLATE = {
  name:'Classic Green', version:1, level:null, designId:'classic-green',
  page:{ size:'A4', margin:28, baseFont:10, fontFamily:'Helvetica' },
  theme:{ accent:'#1B7A66', accent2:'#0F4C40', headerFill:'#1B7A66', zebra:'#F4FAF8', border:'#B7D0C6', ink:'#1F2D28', muted:'#5A6F66', pageBg:'#FFFFFF', radius:5, density:'normal' },
  sections:[
    { id:'header', type:'header', visible:true, locked:true },
    { id:'student-info', type:'infoGrid', visible:true, locked:true, fields:['name','admissionNo','gender','class','level','position','promotion','classSize'] },
    { id:'results', type:'table', visible:true, locked:true, columns:[{id:'no'},{id:'subject'},{id:'ca1'},{id:'ca2'},{id:'ca3'},{id:'exam'},{id:'total',required:true},{id:'grade',required:true},{id:'remark'}] },
    { id:'attendance', type:'keyValue', visible:true, title:'Attendance', fields:['opened','present','late','absent','percent','status'] },
    { id:'summary', type:'keyValue', visible:true, title:'Result Summary', fields:['subjectsOffered','subjectsWithResults','passed','failed','total','average','grade','position'] },
    { id:'grade-key', type:'gradeKey', visible:true },
    { id:'school-summary', type:'keyValue', visible:true, title:'School Summary', fields:['nextTermBegins'] },
    { id:'affective-assessment', type:'keyValue', visible:true, fields:[] },
    { id:'psychomotor-assessment', type:'keyValue', visible:true, fields:[] },
    { id:'comments', type:'comments', visible:true, fields:['teacherComment','headTeacherComment','principalComment','teacherSignature','principalSignature'] },
    { id:'footer', type:'footer', visible:true, fields:['nextTermBegins','dateIssued'] },
  ],
};

router.get('/', async (req,res) => {
  const schoolId=currentTenantId();
  let { rows }=await query(
    'select id, name, level, is_default as "isDefault", version, json, created_at as "createdAt", updated_at as "updatedAt" from report_templates where school_id=$1 and deleted_at is null order by is_default desc, name',
    [schoolId]
  );
  // New schools created after the schema migration get their Classic template
  // lazily on first use, while existing tenants are seeded by the migration.
  if (!rows.length) {
    await transaction(async client => {
      const inserted=(await client.query(
        'insert into report_templates(school_id,name,level,is_default,version,json,created_by,updated_by) values($1,$2,null,true,1,$3,$4,$4) returning id,json',
        [schoolId,'Classic',CLASSIC_TEMPLATE,req.user.id]
      )).rows[0];
      await client.query(
        'insert into report_template_versions(school_id,template_id,version,json,created_by) values($1,$2,1,$3,$4)',
        [schoolId,inserted.id,inserted.json,req.user.id]
      );
    });
    ({ rows }=await query(
      'select id, name, level, is_default as "isDefault", version, json, created_at as "createdAt", updated_at as "updatedAt" from report_templates where school_id=$1 and deleted_at is null order by is_default desc, name',
      [schoolId]
    ));
  }
  res.json({ data: rows });
});
router.get('/:id', async (req,res) => {
  const row=await queryOne('select id, name, level, is_default as "isDefault", version, json from report_templates where school_id=$1 and id=$2 and deleted_at is null',[currentTenantId(),req.params.id]);
  if(!row) throw httpError(404,'Report template not found.');
  res.json(row);
});
router.post('/', adminOnly, async (req,res) => {
  const input=templateSchema.parse(req.body);
  const schoolId=currentTenantId();
  await validateLevel(input.level, schoolId);
  const row=await transaction(async client=>{
    const inserted=await client.query(
      'insert into report_templates(school_id,name,level,json,created_by,updated_by) values($1,$2,$3,$4,$5,$5) returning id,name,level,is_default as "isDefault",version,json',
      [schoolId,input.name,input.level ?? null,{...input,id:undefined,version:1},req.user.id]
    );
    const item=inserted.rows[0];
    await client.query('insert into report_template_versions(school_id,template_id,version,json,created_by) values($1,$2,1,$3,$4)',[schoolId,item.id,item.json,req.user.id]);
    return item;
  });
  res.status(201).json(row);
});
router.put('/:id', adminOnly, async (req,res) => {
  const input=templateSchema.parse(req.body);
  const schoolId=currentTenantId();
  await validateLevel(input.level, schoolId);
  const row=await transaction(async client=>{
    const current=(await client.query('select version from report_templates where school_id=$1 and id=$2 and deleted_at is null for update',[schoolId,req.params.id])).rows[0];
    if(!current) throw httpError(404,'Report template not found.');
    const version=current.version+1;
    const json={...input,id:req.params.id,version};
    const updated=(await client.query(
      'update report_templates set name=$3,level=$4,json=$5,version=$6,updated_by=$7,updated_at=now() where school_id=$1 and id=$2 returning id,name,level,is_default as "isDefault",version,json',
      [schoolId,req.params.id,input.name,input.level ?? null,json,version,req.user.id]
    )).rows[0];
    await client.query('insert into report_template_versions(school_id,template_id,version,json,created_by) values($1,$2,$3,$4,$5)',[schoolId,req.params.id,version,json,req.user.id]);
    return updated;
  });
  res.json(row);
});
router.post('/:id/duplicate', adminOnly, async (req,res) => {
  const schoolId=currentTenantId();
  const source=await queryOne('select name,level,json from report_templates where school_id=$1 and id=$2 and deleted_at is null',[schoolId,req.params.id]);
  if(!source) throw httpError(404,'Report template not found.');
  const name=z.string().trim().min(1).max(80).parse(req.body?.name || source.name+' copy');
  const json={...source.json,name,version:1};
  const row=await transaction(async client=>{
    const inserted=(await client.query('insert into report_templates(school_id,name,level,json,created_by,updated_by) values($1,$2,$3,$4,$5,$5) returning id,name,level,is_default as "isDefault",version,json',[schoolId,name,source.level,json,req.user.id])).rows[0];
    await client.query('insert into report_template_versions(school_id,template_id,version,json,created_by) values($1,$2,1,$3,$4)',[schoolId,inserted.id,json,req.user.id]);
    return inserted;
  });
  res.status(201).json(row);
});
router.post('/:id/default', adminOnly, async (req,res) => {
  const level=z.string().trim().max(60).nullable().parse(req.body?.level ?? null);
  const schoolId=currentTenantId();
  await validateLevel(level, schoolId);
  const row=await transaction(async client=>{
    const found=(await client.query('select id from report_templates where school_id=$1 and id=$2 and deleted_at is null',[schoolId,req.params.id])).rows[0];
    if(!found) throw httpError(404,'Report template not found.');
    await client.query('update report_templates set is_default=false,updated_at=now() where school_id=$1 and coalesce(level,\'\')=coalesce($2,\'\') and deleted_at is null',[schoolId,level]);
    return (await client.query('update report_templates set is_default=true,level=$3,updated_at=now(),updated_by=$4 where school_id=$1 and id=$2 returning id,name,level,is_default as "isDefault",version,json',[schoolId,req.params.id,level,req.user.id])).rows[0];
  });
  res.json(row);
});
router.delete('/:id', adminOnly, async (req,res) => {
  const result=await query(
    'update report_templates set deleted_at=now(),is_default=false,updated_at=now(),updated_by=$3 where school_id=$1 and id=$2 and deleted_at is null returning id',
    [currentTenantId(),req.params.id,req.user.id]
  );
  if(!result.rows.length) throw httpError(404,'Report template not found.');
  res.json({ok:true});
});

export default router;
