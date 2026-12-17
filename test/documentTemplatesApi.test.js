import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { createDocumentTemplatesRouter } from '../src/routes/documentTemplates.js';
import { errorHandler, httpError } from '../src/middleware/errors.js';

const SCHOOL_ID = '11111111-1111-4111-8111-111111111111';
const ADMIN_ID = '22222222-2222-4222-8222-222222222222';
const TEMPLATE_ID = '33333333-3333-4333-8333-333333333333';
const VERSION_ONE_ID = '44444444-4444-4444-8444-444444444444';
const VERSION_TWO_ID = '55555555-5555-4555-8555-555555555555';

const definition = () => ({
  schemaVersion: 1,
  page: {
    size: 'A4',
    orientation: 'portrait',
    margins: { top: 10, right: 10, bottom: 10, left: 10 },
  },
  header: [{ id: 'school-name', type: 'text', binding: 'school.name' }],
  sections: [{
    id: 'student-section',
    columns: 1,
    components: [{ id: 'student-name', type: 'text', binding: 'student.name' }],
  }],
  footer: [],
});

function createState() {
  return { template: null, versions: [], statements: [] };
}

function createDatabase(state) {
  const client = {
    async query(sql, params = []) {
      const statement = sql.replace(/\s+/g, ' ').trim().toLowerCase();
      state.statements.push({ statement, params });

      if (statement.startsWith('insert into document_templates')) {
        state.template = {
          id: TEMPLATE_ID, name: params[1], documentType: params[2],
          status: 'draft', schoolId: params[0],
        };
        return { rows: [{ id: TEMPLATE_ID, name: params[1], documentType: params[2], status: 'draft' }], rowCount: 1 };
      }
      if (statement.startsWith('insert into document_template_versions')) {
        const initialVersion = statement.includes('values ($1, $2, 1, $3, $4::jsonb,');
        const versionNumber = initialVersion ? 1 : Number(params[2]);
        const schemaVersion = Number(params[initialVersion ? 2 : 3]);
        const rawDefinition = params[initialVersion ? 3 : 4];
        const id = versionNumber === 1 ? VERSION_ONE_ID : VERSION_TWO_ID;
        const version = {
          id, templateId: params[1], schoolId: params[0], versionNumber,
          schemaVersion, definition: typeof rawDefinition === 'string' ? JSON.parse(rawDefinition) : rawDefinition,
          status: 'draft', publishedAt: null,
        };
        state.versions.push(version);
        return { rows: [{
          id, versionNumber, schemaVersion: version.schemaVersion,
          definition: version.definition, status: 'draft',
        }], rowCount: 1 };
      }
      if (statement.startsWith('select id, status from document_templates')) {
        const row = state.template?.id === params[1] && state.template.schoolId === params[0]
          ? { id: TEMPLATE_ID, status: state.template.status } : null;
        return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
      }
      if (statement.startsWith('select version_number, schema_version, definition, status from document_template_versions')) {
        const version = state.versions.filter((item) => item.schoolId === params[0] && item.templateId === params[1])
          .sort((a, b) => b.versionNumber - a.versionNumber)[0];
        return { rows: version ? [{
          version_number: version.versionNumber, schema_version: version.schemaVersion,
          definition: version.definition, status: version.status,
        }] : [], rowCount: version ? 1 : 0 };
      }
      if (statement.startsWith('select id, definition, status from document_template_versions')) {
        const version = state.versions.find((item) => item.id === params[2] && item.templateId === params[1] && item.schoolId === params[0]);
        return { rows: version ? [{ id: version.id, definition: version.definition, status: version.status }] : [], rowCount: version ? 1 : 0 };
      }
      if (statement.startsWith("update document_template_versions set status = 'published'")) {
        const version = state.versions.find((item) => item.id === params[3] && item.templateId === params[2] && item.schoolId === params[1]);
        if (!version || version.status !== 'draft') return { rows: [], rowCount: 0 };
        version.status = 'published';
        version.publishedAt = '2099-01-01T00:00:00.000Z';
        return { rows: [{
          id: version.id, versionNumber: version.versionNumber,
          schemaVersion: version.schemaVersion, definition: version.definition,
          status: version.status, publishedAt: version.publishedAt,
        }], rowCount: 1 };
      }
      if (statement.startsWith("update document_templates set status = 'active'")) {
        if (state.template?.id === params[2] && state.template.schoolId === params[1]) state.template.status = 'active';
        return { rows: [], rowCount: 1 };
      }
      throw new Error(`Unexpected document-template SQL: ${statement}`);
    },
  };

  return {
    async query(sql, params = []) {
      const statement = sql.replace(/\s+/g, ' ').trim().toLowerCase();
      state.statements.push({ statement, params });
      if (statement.startsWith('update document_templates set updated_by')) {
        return { rows: [], rowCount: 1 };
      }
      if (statement.startsWith('select id, version_number as "versionnumber"')) {
        return { rows: state.versions.filter((item) => item.schoolId === params[0] && item.templateId === params[1]).map((item) => ({
          id: item.id, versionNumber: item.versionNumber, schemaVersion: item.schemaVersion,
          definition: item.definition, status: item.status, createdAt: null, publishedAt: item.publishedAt,
        })), rowCount: state.versions.length };
      }
      if (statement.startsWith('select t.id, t.name')) {
        return { rows: state.template && state.template.schoolId === params[0] ? [{
          id: state.template.id, name: state.template.name, documentType: state.template.documentType,
          status: state.template.status, publishedVersionId: state.versions.find((v) => v.status === 'published')?.id ?? null,
          publishedVersion: state.versions.find((v) => v.status === 'published')?.versionNumber ?? null,
        }] : [], rowCount: state.template ? 1 : 0 };
      }
      throw new Error(`Unexpected document-template query: ${statement}`);
    },
    async queryOne(sql, params = []) {
      const statement = sql.replace(/\s+/g, ' ').trim().toLowerCase();
      state.statements.push({ statement, params });
      if (statement.startsWith('select document_type as "documenttype" from document_templates')) {
        return state.template?.schoolId === params[0] && state.template.id === params[1]
          ? { documentType: state.template.documentType } : undefined;
      }
      if (statement.startsWith('select definition, status from document_template_versions')) {
        const version = state.versions.find((item) => item.schoolId === params[0] && item.templateId === params[1] && item.id === params[2]);
        return version ? { definition: version.definition, status: version.status } : undefined;
      }
      if (statement.startsWith('update document_template_versions')) {
        const version = state.versions.find((item) => item.schoolId === params[2] && item.templateId === params[3] && item.id === params[4]);
        if (!version || version.status !== 'draft') return undefined;
        version.definition = JSON.parse(params[1]);
        version.schemaVersion = Number(params[0]);
        return { id: version.id, versionNumber: version.versionNumber, schemaVersion: version.schemaVersion, definition: version.definition, status: version.status };
      }
      if (statement.startsWith('select status from document_template_versions')) {
        const version = state.versions.find((item) => item.schoolId === params[0] && item.templateId === params[1] && item.id === params[2]);
        return version ? { status: version.status } : undefined;
      }
      if (statement.startsWith('update document_templates set status =')) {
        const template = state.template?.schoolId === params[1] && state.template.id === params[2] ? state.template : null;
        if (!template || template.status === 'archived') return undefined;
        template.status = 'archived';
        return { id: template.id, name: template.name, status: template.status };
      }
      if (statement.startsWith('select id, name, document_type')) {
        const template = state.template?.schoolId === params[0] && state.template.id === params[1] ? state.template : null;
        return template ? { id: template.id, name: template.name, documentType: template.documentType, status: template.status } : undefined;
      }
      throw new Error(`Unexpected document-template queryOne: ${statement}`);
    },
    async transaction(callback) { return callback(client); },
    currentTenantId() { return SCHOOL_ID; },
    requireFeature() { return (_req, _res, next) => next(); },
    async buildReportCardData(input) {
      state.lastReportCardInput = input;
      return {
        school: { name: 'Actual Tenant School' },
        student: { name: 'Actual Student' },
      };
    },
    async renderPdf(definition, data) {
      state.lastPdfInput = { definition, data };
      return Buffer.from('%PDF-mock-document');
    },
  };
}

async function startApi(state, dependencies = createDatabase(state)) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: ADMIN_ID, role: 'admin', schoolId: SCHOOL_ID };
    next();
  });
  app.use('/api/document-templates', createDocumentTemplatesRouter(dependencies));
  app.use(errorHandler);
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    state,
    async request(path, body, method = 'POST') {
      const response = await fetch(`http://127.0.0.1:${address.port}${path}`, {
        method,
        headers: { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const contentType = response.headers.get('content-type') || '';
      const responseBody = contentType.includes('application/pdf')
        ? Buffer.from(await response.arrayBuffer())
        : await response.json();
      return { status: response.status, body: responseBody, headers: response.headers };
    },
    async close() { await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); },
  };
}

test('school admin creates a tenant-owned document template with a validated draft version', async (t) => {
  const api = await startApi(createState());
  t.after(() => api.close());

  const response = await api.request('/api/document-templates', {
    name: 'Primary Report Card',
    documentType: 'report_card',
    definition: definition(),
  });

  assert.equal(response.status, 201);
  assert.equal(response.body.id, TEMPLATE_ID);
  assert.equal(response.body.version.versionNumber, 1);
  assert.equal(response.body.version.status, 'draft');
  assert.equal(api.state.template.schoolId, SCHOOL_ID);
  assert.equal(api.state.versions.length, 1);
});

test('template draft can be validated and published as an immutable version', async (t) => {
  const api = await startApi(createState());
  t.after(() => api.close());

  const created = await api.request('/api/document-templates', {
    name: 'Primary Report Card', documentType: 'report_card', definition: definition(),
  });
  assert.equal(created.status, 201);

  const validated = await api.request(`/api/document-templates/${TEMPLATE_ID}/versions/${VERSION_ONE_ID}/validate`, {});
  assert.equal(validated.status, 200);
  assert.equal(validated.body.valid, true);

  const published = await api.request(`/api/document-templates/${TEMPLATE_ID}/versions/${VERSION_ONE_ID}/publish`, {});
  assert.equal(published.status, 200);
  assert.equal(published.body.status, 'published');
  assert.equal(api.state.template.status, 'active');
});

test('published template versions cannot be edited and new edits require a new draft version', async (t) => {
  const api = await startApi(createState());
  t.after(() => api.close());

  await api.request('/api/document-templates', {
    name: 'Primary Report Card', documentType: 'report_card', definition: definition(),
  });
  await api.request(`/api/document-templates/${TEMPLATE_ID}/versions/${VERSION_ONE_ID}/publish`, {});

  const edit = await api.request(`/api/document-templates/${TEMPLATE_ID}/versions/${VERSION_ONE_ID}`, {
    definition: definition(),
  }, 'PUT');
  assert.equal(edit.status, 409);

  const next = await api.request(`/api/document-templates/${TEMPLATE_ID}/versions`, {});
  assert.equal(next.status, 201);
  assert.equal(next.body.versionNumber, 2);
  assert.equal(next.body.status, 'draft');
});

test('document template routes deny requests when the optional feature is inactive', async (t) => {
  const state = createState();
  const dependencies = createDatabase(state);
  dependencies.requireFeature = () => (_req, _res, next) => next(httpError(403, 'Document Designer is not active.'));
  const api = await startApi(state, dependencies);
  t.after(() => api.close());

  const response = await api.request('/api/document-templates', undefined, 'GET');
  assert.equal(response.status, 403);
  assert.equal(state.statements.length, 0);
});

test('image components are rejected until tenant-scoped asset storage is available', async (t) => {
  const api = await startApi(createState());
  t.after(() => api.close());
  const invalid = definition();
  invalid.header.push({
    id: 'school-logo', type: 'image',
    assetId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    alt: 'School logo', widthMm: 30, heightMm: 30,
  });

  const response = await api.request('/api/document-templates', {
    name: 'Primary Report Card', documentType: 'report_card', definition: invalid,
  });
  assert.equal(response.status, 400);
  assert.equal(api.state.template, null);
});


test('school admin can preview a tenant-owned draft with representative sample data', async (t) => {
  const state = createState();
  const api = await startApi(state);
  t.after(() => api.close());

  await api.request('/api/document-templates', {
    name: 'Primary Report Card', documentType: 'report_card', definition: definition(),
  });
  const preview = await api.request(
    `/api/document-templates/${TEMPLATE_ID}/versions/${VERSION_ONE_ID}/preview`,
    {}
  );

  assert.equal(preview.status, 200);
  assert.equal(preview.body.sample, true);
  assert.equal(preview.body.status, 'draft');
  assert.match(preview.body.html, /Nextech Demonstration School/);
  assert.match(preview.body.html, /Amina Yusuf/);
  const lookup = state.statements.find((item) =>
    item.statement.startsWith('select definition, status from document_template_versions')
  );
  assert.deepEqual(lookup.params, [SCHOOL_ID, TEMPLATE_ID, VERSION_ONE_ID]);
});

test('sample preview returns not found for a template version outside the current school', async (t) => {
  const api = await startApi(createState());
  t.after(() => api.close());

  const response = await api.request(
    `/api/document-templates/${TEMPLATE_ID}/versions/${VERSION_ONE_ID}/preview`,
    {}
  );
  assert.equal(response.status, 404);
});


test('report-card preview uses tenant-owned template and official report data assembly', async (t) => {
  const state = createState();
  const api = await startApi(state);
  t.after(() => api.close());

  await api.request('/api/document-templates', {
    name: 'Primary Report Card', documentType: 'report_card', definition: definition(),
  });
  const input = {
    classId: '66666666-6666-4666-8666-666666666666',
    studentId: '77777777-7777-4777-8777-777777777777',
    year: '2026/2027',
    term: 'First Term',
  };
  const preview = await api.request(
    `/api/document-templates/${TEMPLATE_ID}/versions/${VERSION_ONE_ID}/preview/report-card`,
    input
  );

  assert.equal(preview.status, 200);
  assert.equal(preview.body.sample, false);
  assert.match(preview.body.html, /Actual Tenant School/);
  assert.match(preview.body.html, /Actual Student/);
  assert.deepEqual(state.lastReportCardInput, input);
  const templateLookup = state.statements.find((item) =>
    item.statement.startsWith('select document_type as "documenttype" from document_templates')
  );
  assert.deepEqual(templateLookup.params, [SCHOOL_ID, TEMPLATE_ID]);
});

test('report-card preview rejects templates of another document type', async (t) => {
  const state = createState();
  const api = await startApi(state);
  t.after(() => api.close());

  await api.request('/api/document-templates', {
    name: 'Broadsheet', documentType: 'broadsheet', definition: definition(),
  });
  const response = await api.request(
    `/api/document-templates/${TEMPLATE_ID}/versions/${VERSION_ONE_ID}/preview/report-card`,
    {
      classId: '66666666-6666-4666-8666-666666666666',
      studentId: '77777777-7777-4777-8777-777777777777',
      year: '2026/2027',
      term: 'First Term',
    }
  );
  assert.equal(response.status, 409);
  assert.equal(state.lastReportCardInput, undefined);
});

test('report-card PDF preview returns a PDF generated from tenant-owned report data', async (t) => {
  const state = createState();
  const api = await startApi(state);
  t.after(() => api.close());

  await api.request('/api/document-templates', {
    name: 'Primary Report Card', documentType: 'report_card', definition: definition(),
  });
  const input = {
    classId: '66666666-6666-4666-8666-666666666666',
    studentId: '77777777-7777-4777-8777-777777777777',
    year: '2026/2027',
    term: 'First Term',
  };
  const response = await api.request(
    `/api/document-templates/${TEMPLATE_ID}/versions/${VERSION_ONE_ID}/preview/report-card.pdf`,
    input
  );

  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /application\/pdf/);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.body.subarray(0, 5).toString('ascii'), '%PDF-');
  assert.deepEqual(state.lastReportCardInput, input);
  assert.equal(state.lastPdfInput.data.school.name, 'Actual Tenant School');
  const versionLookup = state.statements.find((item) =>
    item.statement.startsWith('select definition, status from document_template_versions')
  );
  assert.deepEqual(versionLookup.params, [SCHOOL_ID, TEMPLATE_ID, VERSION_ONE_ID]);
});

test('report-card PDF preview rejects a non-report-card template before loading report data', async (t) => {
  const state = createState();
  const api = await startApi(state);
  t.after(() => api.close());

  await api.request('/api/document-templates', {
    name: 'Broadsheet', documentType: 'broadsheet', definition: definition(),
  });
  const response = await api.request(
    `/api/document-templates/${TEMPLATE_ID}/versions/${VERSION_ONE_ID}/preview/report-card.pdf`,
    {
      classId: '66666666-6666-4666-8666-666666666666',
      studentId: '77777777-7777-4777-8777-777777777777',
      year: '2026/2027',
      term: 'First Term',
    }
  );
  assert.equal(response.status, 409);
  assert.equal(state.lastReportCardInput, undefined);
});
