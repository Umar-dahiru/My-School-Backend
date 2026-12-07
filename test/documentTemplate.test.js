import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DOCUMENT_TEMPLATE_SCHEMA_VERSION,
  validateDocumentTemplate,
} from '../src/utils/documentTemplate.js';

const validTemplate = () => ({
  schemaVersion: DOCUMENT_TEMPLATE_SCHEMA_VERSION,
  page: {
    size: 'A4',
    orientation: 'portrait',
    margins: { top: 10, right: 10, bottom: 12, left: 10 },
  },
  header: [
    { id: 'school-title', type: 'text', binding: 'school.name', style: { bold: true, fontSize: 18 } },
  ],
  sections: [
    {
      id: 'student-details',
      title: 'Student details',
      columns: 2,
      components: [
        { id: 'student-name', type: 'text', text: 'Student:', style: { bold: true } },
        { id: 'student-name-value', type: 'text', binding: 'student.name' },
        {
          id: 'subject-results',
          type: 'table',
          rowsBinding: 'results.subjects',
          columns: [
            { header: 'Subject', field: 'subject.name' },
            { header: 'Total', field: 'subject.total' },
            { header: 'Grade', field: 'subject.grade' },
          ],
        },
      ],
    },
  ],
  footer: [],
});

test('document template validator accepts approved declarative components and bindings', () => {
  const result = validateDocumentTemplate(validTemplate());
  assert.equal(result.schemaVersion, 1);
  assert.equal(result.sections[0].components[1].binding, 'student.name');
  assert.equal(result.sections[0].components[2].rowsBinding, 'results.subjects');
  assert.equal(result.header.length, 1);
});

test('document template validator rejects unknown data bindings and arbitrary field paths', () => {
  const template = validTemplate();
  template.sections[0].components[1].binding = 'student.guardian.phone';

  assert.throws(() => validateDocumentTemplate(template), /Invalid enum value|Expected/);
});

test('document template validator rejects executable markup and unknown component properties', () => {
  const template = validTemplate();
  template.sections[0].components[0].html = '<script>alert(1)</script>';

  assert.throws(() => validateDocumentTemplate(template), /Unrecognized key/);
});

test('document template validator rejects unsupported component types', () => {
  const template = validTemplate();
  template.sections[0].components.push({ id: 'custom-code', type: 'javascript', source: 'return 1' });

  assert.throws(() => validateDocumentTemplate(template), /Invalid discriminator value/);
});

test('document template validator enforces school-scoped asset allowlists', () => {
  const template = validTemplate();
  template.sections[0].components.push({
    id: 'school-logo',
    type: 'image',
    assetId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    alt: 'School logo',
    widthMm: 30,
    heightMm: 30,
  });

  assert.throws(
    () => validateDocumentTemplate(template, { allowedAssetIds: new Set() }),
    /not available to this school/
  );
  assert.doesNotThrow(
    () => validateDocumentTemplate(template, { allowedAssetIds: ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'] })
  );
});

test('document template validator rejects duplicate element identifiers', () => {
  const template = validTemplate();
  template.sections[0].components.push({ id: 'student-name', type: 'divider' });

  assert.throws(() => validateDocumentTemplate(template), /Duplicate template element id/);
});

test('document template validator enforces the payload size limit', () => {
  const template = validTemplate();
  template.sections[0].components[0].text = 'x'.repeat(110 * 1024);

  assert.throws(() => validateDocumentTemplate(template), /100 KiB size limit/);
});

test('document template validator rejects comparison conditions without values', () => {
  const template = validTemplate();
  template.sections[0].components[0].visibleWhen = {
    binding: 'student.name',
    operator: 'eq',
  };

  assert.throws(() => validateDocumentTemplate(template), /comparison value is required/i);
});
