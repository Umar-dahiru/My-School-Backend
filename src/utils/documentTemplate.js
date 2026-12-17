import { z } from 'zod';

export const DOCUMENT_TEMPLATE_SCHEMA_VERSION = 1;
export const MAX_DOCUMENT_TEMPLATE_BYTES = 100 * 1024;

export const DOCUMENT_BINDINGS = Object.freeze([
  'school.name',
  'school.address',
  'school.phone',
  'student.name',
  'student.admissionNumber',
  'student.className',
  'student.section',
  'academic.year',
  'academic.term',
  'teacher.name',
  'headTeacher.name',
  'principal.name',
  'attendance.present',
  'attendance.absent',
  'attendance.late',
  'attendance.totalDays',
  'report.overallComment',
  'report.promotionStatus',
  'development.behaviour',
  'development.punctuality',
]);

export const DOCUMENT_TABLE_BINDINGS = Object.freeze([
  'results.subjects',
]);

const bindingSchema = z.enum(DOCUMENT_BINDINGS);
const idSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const colorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/);

const styleSchema = z.object({
  fontSize: z.number().int().min(6).max(36).optional(),
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  color: colorSchema.optional(),
  align: z.enum(['left', 'center', 'right']).optional(),
}).strict();

const visibilitySchema = z.object({
  binding: bindingSchema,
  operator: z.enum(['eq', 'neq', 'exists', 'gt', 'gte', 'lt', 'lte']),
  value: z.union([z.string().max(200), z.number(), z.boolean()]).optional(),
}).strict().superRefine((condition, context) => {
  if (condition.operator !== 'exists' && condition.value === undefined) {
    context.addIssue({
      code: 'custom',
      path: ['value'],
      message: 'A comparison value is required for this visibility operator.',
    });
  }
});

const textComponentSchema = z.object({
  id: idSchema,
  type: z.literal('text'),
  text: z.string().max(4000).optional(),
  binding: bindingSchema.optional(),
  style: styleSchema.optional(),
  visibleWhen: visibilitySchema.optional(),
}).strict();

const imageComponentSchema = z.object({
  id: idSchema,
  type: z.literal('image'),
  assetId: z.string().uuid(),
  alt: z.string().trim().min(1).max(200),
  widthMm: z.number().positive().max(180),
  heightMm: z.number().positive().max(250),
  align: z.enum(['left', 'center', 'right']).default('center'),
}).strict();

const tableColumnSchema = z.object({
  header: z.string().trim().min(1).max(100),
  field: z.enum([
    'subject.name',
    'subject.ca1',
    'subject.ca2',
    'subject.ca3',
    'subject.exam',
    'subject.total',
    'subject.grade',
    'subject.remark',
  ]),
  widthPercent: z.number().positive().max(100).optional(),
}).strict();

const tableComponentSchema = z.object({
  id: idSchema,
  type: z.literal('table'),
  rowsBinding: z.enum(DOCUMENT_TABLE_BINDINGS),
  columns: z.array(tableColumnSchema).min(1).max(12),
  repeatHeader: z.boolean().default(true),
}).strict();

const dividerComponentSchema = z.object({
  id: idSchema,
  type: z.literal('divider'),
}).strict();

const spacerComponentSchema = z.object({
  id: idSchema,
  type: z.literal('spacer'),
  heightMm: z.number().min(1).max(50),
}).strict();

const componentSchema = z.discriminatedUnion('type', [
  textComponentSchema,
  imageComponentSchema,
  tableComponentSchema,
  dividerComponentSchema,
  spacerComponentSchema,
]);

const sectionSchema = z.object({
  id: idSchema,
  title: z.string().trim().max(120).optional(),
  columns: z.number().int().min(1).max(4).default(1),
  components: z.array(componentSchema).max(50),
}).strict();

const marginsSchema = z.object({
  top: z.number().min(0).max(30),
  right: z.number().min(0).max(30),
  bottom: z.number().min(0).max(30),
  left: z.number().min(0).max(30),
}).strict();

const documentTemplateSchema = z.object({
  schemaVersion: z.literal(DOCUMENT_TEMPLATE_SCHEMA_VERSION),
  page: z.object({
    size: z.enum(['A4', 'Letter', 'Legal']),
    orientation: z.enum(['portrait', 'landscape']),
    margins: marginsSchema,
  }).strict(),
  header: z.array(componentSchema).max(30).default([]),
  sections: z.array(sectionSchema).min(1).max(20),
  footer: z.array(componentSchema).max(30).default([]),
}).strict().superRefine((template, context) => {
  const ids = new Set();
  const components = [
    ...template.header,
    ...template.sections.flatMap((section) => section.components),
    ...template.footer,
  ];

  for (const section of template.sections) {
    if (ids.has(section.id)) {
      context.addIssue({ code: 'custom', path: ['sections'], message: `Duplicate template element id: ${section.id}` });
    }
    ids.add(section.id);
  }

  for (const component of components) {
    if (component.type === 'text' && component.text === undefined && component.binding === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['sections'],
        message: `Text component ${component.id} must provide literal text or an approved data binding.`,
      });
    }
    if (ids.has(component.id)) {
      context.addIssue({ code: 'custom', path: ['sections'], message: `Duplicate template element id: ${component.id}` });
    }
    ids.add(component.id);
  }

  if (components.length > 200) {
    context.addIssue({
      code: 'custom',
      path: ['sections'],
      message: 'A template cannot contain more than 200 components.',
    });
  }
});

/**
 * Validate an untrusted template definition before persistence or rendering.
 * Templates contain declarative data only: no HTML, CSS, JavaScript, SQL,
 * arbitrary field paths, or executable expressions are accepted.
 */
export function validateDocumentTemplate(value, options = {}) {
  let serialized;
  try {
    serialized = JSON.stringify(value);
  } catch {
    throw new TypeError('Template must be a JSON-serializable object.');
  }

  if (typeof serialized !== 'string' || Buffer.byteLength(serialized, 'utf8') > MAX_DOCUMENT_TEMPLATE_BYTES) {
    throw new RangeError('Document template exceeds the 100 KiB size limit.');
  }

  const template = documentTemplateSchema.parse(value);
  if (options.allowedAssetIds) {
    const allowed = options.allowedAssetIds instanceof Set
      ? options.allowedAssetIds
      : new Set(options.allowedAssetIds);
    const images = [
      ...template.header,
      ...template.sections.flatMap((section) => section.components),
      ...template.footer,
    ].filter((component) => component.type === 'image');

    for (const image of images) {
      if (!allowed.has(image.assetId)) {
        throw new Error(`Template asset is not available to this school: ${image.assetId}`);
      }
    }
  }

  return template;
}
