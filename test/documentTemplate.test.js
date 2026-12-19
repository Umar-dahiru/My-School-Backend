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

  assert.throws(() => validateDocumentTemplate(template), /Invalid enum value|Invalid option|Expected/);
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

import { resolveDocumentTemplate } from '../src/utils/documentBindingResolver.js';

test('document binding resolver resolves only approved scalar bindings and table fields', () => {
  const template = validTemplate();
  const result = resolveDocumentTemplate(template, {
    school: { name: 'Nextech Academy' },
    student: { name: 'Amina' },
    results: { subjects: [{ subject: { name: 'Mathematics', total: 87, grade: 'A' } }] },
  });

  assert.equal(result.header[0].resolvedText, 'Nextech Academy');
  assert.equal(result.sections[0].components[1].resolvedText, 'Amina');
  assert.deepEqual(result.sections[0].components[2].resolvedRows, [{
    'subject.name': 'Mathematics',
    'subject.total': 87,
    'subject.grade': 'A',
  }]);
});

test('document binding resolver uses own properties and does not traverse prototype properties', () => {
  const template = validTemplate();
  template.header[0].binding = 'school.name';
  const data = Object.create({ school: { name: 'Injected' } });

  assert.equal(resolveDocumentTemplate(template, data).header[0].resolvedText, '');
});

test('document binding resolver applies visibility conditions without evaluating expressions', () => {
  const template = validTemplate();
  template.header[0].visibleWhen = { binding: 'student.name', operator: 'exists' };

  assert.equal(resolveDocumentTemplate(template, { student: { name: 'Amina' } }).header[0].visible, true);
  assert.equal(resolveDocumentTemplate(template, { student: { name: '' } }).header[0].visible, false);
});

test('document binding resolver rejects object values and malformed table collections', () => {
  const template = validTemplate();
  assert.throws(
    () => resolveDocumentTemplate(template, { school: { name: { html: '<b>unsafe</b>' } } }),
    /must resolve to a scalar/
  );
  assert.throws(
    () => resolveDocumentTemplate(template, { results: { subjects: {} } }),
    /must resolve to an array/
  );
});

test('document binding resolver enforces the maximum table row count', () => {
  const template = validTemplate();
  const rows = Array.from({ length: 1001 }, () => ({ subject: { name: 'Math' } }));
  assert.throws(
    () => resolveDocumentTemplate(template, { results: { subjects: rows } }),
    /exceeds 1000 rows/
  );
});

import { renderDocumentTemplateHtml } from '../src/utils/documentTemplateRenderer.js';

test('document HTML renderer escapes literal and bound text', () => {
  const template = validTemplate();
  template.header[0].text = '<script>alert("x")</script>';
  delete template.header[0].binding;
  const html = renderDocumentTemplateHtml(template, {
    student: { name: '<img src=x onerror=alert(1)>' },
  });

  assert.match(html, /&lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt;/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(html, /<script>|<img\b/i);
});

test('document HTML renderer uses only validated page and typography tokens', () => {
  const template = validTemplate();
  template.page.orientation = 'landscape';
  template.sections[0].components[0].style = {
    fontSize: 14, bold: true, color: '#123abc', align: 'center',
  };
  const html = renderDocumentTemplateHtml(template, {});

  assert.match(html, /size: A4 landscape/);
  assert.match(html, /font-size:14pt/);
  assert.match(html, /font-weight:700/);
  assert.match(html, /color:#123abc/);
  assert.match(html, /text-align:center/);
});

test('document HTML renderer emits approved table fields and applies visibility rules', () => {
  const template = validTemplate();
  template.sections[0].components[0].visibleWhen = {
    binding: 'student.name', operator: 'exists',
  };
  const html = renderDocumentTemplateHtml(template, {
    student: { name: '' },
    results: { subjects: [{ subject: { name: 'Science', total: 91 } }] },
  });

  assert.doesNotMatch(html, /data-component-id="student-name"/);
  assert.match(html, /<th>Subject<\/th>/);
  assert.match(html, /<td>Science<\/td>/);
  assert.match(html, /<td>91<\/td>/);
});

test('document HTML renderer fails closed for images until tenant assets are available', () => {
  const template = validTemplate();
  template.sections[0].components.push({
    id: 'school-logo', type: 'image',
    assetId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    alt: 'Logo', widthMm: 25, heightMm: 25,
  });

  assert.throws(
    () => renderDocumentTemplateHtml(template, {}),
    /requires tenant-scoped asset storage/
  );
});
