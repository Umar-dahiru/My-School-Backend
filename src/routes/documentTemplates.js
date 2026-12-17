import { Router } from 'express';
import { z } from 'zod';
import { query as defaultQuery, queryOne as defaultQueryOne, transaction as defaultTransaction, currentTenantId as defaultCurrentTenantId } from '../db.js';
import { adminOnly } from '../middleware/auth.js';
import { httpError } from '../middleware/errors.js';
import { requireFeature as defaultRequireFeature } from '../utils/featureAccess.js';
import { FEATURE_KEYS } from '../utils/featureKeys.js';
import { validateDocumentTemplate } from '../utils/documentTemplate.js';
import { renderDocumentTemplateHtml } from '../utils/documentTemplateRenderer.js';
import { renderDocumentTemplatePdf as defaultRenderDocumentTemplatePdf } from '../utils/documentTemplatePdfRenderer.js';
import { createDocumentPreviewData } from '../utils/documentPreviewData.js';
import { buildDocumentReportCardData as defaultBuildReportCardData } from './reports.js';

const DOCUMENT_TYPES = ['report_card', 'broadsheet', 'transcript', 'attendance_summary', 'certificate'];
const templateIdSchema = z.string().uuid();

function validateDefinition(definition) {
  try {
    // Until the tenant asset API exists, templates cannot reference image assets.
    return validateDocumentTemplate(definition, { allowedAssetIds: new Set() });
  } catch (error) {
    if (error?.name === 'ZodError') throw error;
    throw httpError(400, error.message || 'Document template definition is invalid.');
  }
}

export function createDocumentTemplatesRouter(dependencies = {}) {
  const {
    query = defaultQuery,
    queryOne = defaultQueryOne,
    transaction = defaultTransaction,
    currentTenantId = defaultCurrentTenantId,
    requireFeature = defaultRequireFeature,
    buildReportCardData = defaultBuildReportCardData,
    renderPdf = defaultRenderDocumentTemplatePdf,
  } = dependencies;

  const router = Router();
  router.use(adminOnly, requireFeature(FEATURE_KEYS.DOCUMENT_DESIGNER));

  function schoolId() {
    const id = currentTenantId();
    if (!id) throw httpError(401, 'School context is required.');
    return id;
  }

  router.get('/', async (_req, res) => {
    const { rows } = await query(
      `select t.id, t.name, t.document_type as "documentType", t.status,
              t.created_at as "createdAt", t.updated_at as "updatedAt",
              published.id as "publishedVersionId",
              published.version_number as "publishedVersion"
         from document_templates t
         left join lateral (
           select id, version_number
             from document_template_versions
            where school_id = t.school_id and template_id = t.id and status = 'published'
            order by version_number desc
            limit 1
         ) published on true
        where t.school_id = $1 and t.status <> 'archived'
        order by t.updated_at desc, t.name`,
      [schoolId()]
    );
    res.json({ data: rows });
  });

  router.post('/', async (req, res) => {
    const input = z.object({
      name: z.string().trim().min(2).max(120),
      documentType: z.enum(DOCUMENT_TYPES),
      definition: z.unknown(),
    }).strict().parse(req.body);
    const definition = validateDefinition(input.definition);
    const id = schoolId();

    const created = await transaction(async (client) => {
      const template = (await client.query(
        `insert into document_templates
           (school_id, name, document_type, status, created_by, updated_by)
         values ($1, $2, $3, 'draft', $4, $4)
         returning id, name, document_type as "documentType", status`,
        [id, input.name, input.documentType, req.user.id]
      )).rows[0];

      const version = (await client.query(
        `insert into document_template_versions
           (school_id, template_id, version_number, schema_version, definition, status, created_by)
         values ($1, $2, 1, $3, $4::jsonb, 'draft', $5)
         returning id, version_number as "versionNumber", schema_version as "schemaVersion", status`,
        [id, template.id, definition.schemaVersion, JSON.stringify(definition), req.user.id]
      )).rows[0];

      return { ...template, version };
    });

    res.status(201).json(created);
  });

  router.get('/:templateId', async (req, res) => {
    const { templateId } = z.object({ templateId: templateIdSchema }).parse(req.params);
    const id = schoolId();
    const template = await queryOne(
      `select id, name, document_type as "documentType", status,
              created_at as "createdAt", updated_at as "updatedAt"
         from document_templates
        where school_id = $1 and id = $2`,
      [id, templateId]
    );
    if (!template) throw httpError(404, 'Document template not found.');

    const { rows: versions } = await query(
      `select id, version_number as "versionNumber", schema_version as "schemaVersion",
              definition, status, created_at as "createdAt", published_at as "publishedAt"
         from document_template_versions
        where school_id = $1 and template_id = $2
        order by version_number desc`,
      [id, templateId]
    );
    res.json({ ...template, versions });
  });

  router.put('/:templateId/versions/:versionId', async (req, res) => {
    const { templateId, versionId } = z.object({
      templateId: templateIdSchema,
      versionId: templateIdSchema,
    }).parse(req.params);
    const input = z.object({ definition: z.unknown() }).strict().parse(req.body);
    const definition = validateDefinition(input.definition);
    const id = schoolId();

    const updated = await queryOne(
      `update document_template_versions
          set schema_version = $1, definition = $2::jsonb
        where school_id = $3 and template_id = $4 and id = $5 and status = 'draft'
        returning id, version_number as "versionNumber", schema_version as "schemaVersion",
                  definition, status`,
      [definition.schemaVersion, JSON.stringify(definition), id, templateId, versionId]
    );
    if (!updated) {
      const existing = await queryOne(
        'select status from document_template_versions where school_id = $1 and template_id = $2 and id = $3',
        [id, templateId, versionId]
      );
      if (!existing) throw httpError(404, 'Draft template version not found.');
      throw httpError(409, 'Published template versions are immutable. Create a new draft version.');
    }

    await query(
      'update document_templates set updated_by = $1, updated_at = now() where school_id = $2 and id = $3',
      [req.user.id, id, templateId]
    );
    res.json(updated);
  });

  router.post('/:templateId/versions', async (req, res) => {
    const { templateId } = z.object({ templateId: templateIdSchema }).parse(req.params);
    const id = schoolId();

    const version = await transaction(async (client) => {
      const template = (await client.query(
        'select id, status from document_templates where school_id = $1 and id = $2 for update',
        [id, templateId]
      )).rows[0];
      if (!template) throw httpError(404, 'Document template not found.');
      if (template.status === 'archived') throw httpError(409, 'Archived templates cannot create new versions.');

      const latest = (await client.query(
        `select version_number, schema_version, definition, status
           from document_template_versions
          where school_id = $1 and template_id = $2
          order by version_number desc limit 1 for update`,
        [id, templateId]
      )).rows[0];
      if (!latest || latest.status !== 'published') {
        throw httpError(409, 'Publish the current draft before creating another version.');
      }

      return (await client.query(
        `insert into document_template_versions
           (school_id, template_id, version_number, schema_version, definition, status, created_by)
         values ($1, $2, $3, $4, $5::jsonb, 'draft', $6)
         returning id, version_number as "versionNumber", schema_version as "schemaVersion",
                   definition, status`,
        [id, templateId, Number(latest.version_number) + 1, latest.schema_version,
          JSON.stringify(latest.definition), req.user.id]
      )).rows[0];
    });

    res.status(201).json(version);
  });

  router.post('/:templateId/versions/:versionId/validate', async (req, res) => {
    const { templateId, versionId } = z.object({
      templateId: templateIdSchema,
      versionId: templateIdSchema,
    }).parse(req.params);
    const version = await queryOne(
      `select definition, status
         from document_template_versions
        where school_id = $1 and template_id = $2 and id = $3`,
      [schoolId(), templateId, versionId]
    );
    if (!version) throw httpError(404, 'Template version not found.');
    validateDefinition(version.definition);
    res.json({ valid: true, status: version.status, schemaVersion: version.definition.schemaVersion });
  });


  router.post('/:templateId/versions/:versionId/preview', async (req, res) => {
    const { templateId, versionId } = z.object({
      templateId: templateIdSchema,
      versionId: templateIdSchema,
    }).parse(req.params);
    const version = await queryOne(
      `select definition, status
         from document_template_versions
        where school_id = $1 and template_id = $2 and id = $3`,
      [schoolId(), templateId, versionId]
    );
    if (!version) throw httpError(404, 'Template version not found.');

    const definition = validateDefinition(version.definition);
    const html = renderDocumentTemplateHtml(definition, createDocumentPreviewData());
    res.json({ html, status: version.status, sample: true });
  });


  router.post('/:templateId/versions/:versionId/preview/report-card', async (req, res) => {
    const { templateId, versionId } = z.object({
      templateId: templateIdSchema,
      versionId: templateIdSchema,
    }).parse(req.params);
    const input = z.object({
      classId: z.string().uuid(),
      studentId: z.string().uuid(),
      year: z.string().min(4).max(20),
      term: z.enum(['First Term', 'Second Term', 'Third Term']),
    }).strict().parse(req.body);

    const id = schoolId();
    const template = await queryOne(
      'select document_type as "documentType" from document_templates where school_id = $1 and id = $2',
      [id, templateId]
    );
    if (!template) throw httpError(404, 'Document template not found.');
    if (template.documentType !== 'report_card') {
      throw httpError(409, 'This preview endpoint supports report-card templates only.');
    }

    const version = await queryOne(
      `select definition, status
         from document_template_versions
        where school_id = $1 and template_id = $2 and id = $3`,
      [id, templateId, versionId]
    );
    if (!version) throw httpError(404, 'Template version not found.');

    const definition = validateDefinition(version.definition);
    const data = await buildReportCardData(input);
    const html = renderDocumentTemplateHtml(definition, data);
    res.json({ html, status: version.status, sample: false });
  });

  router.post('/:templateId/versions/:versionId/preview/report-card.pdf', async (req, res) => {
    const { templateId, versionId } = z.object({
      templateId: templateIdSchema,
      versionId: templateIdSchema,
    }).parse(req.params);
    const input = z.object({
      classId: z.string().uuid(),
      studentId: z.string().uuid(),
      year: z.string().min(4).max(20),
      term: z.enum(['First Term', 'Second Term', 'Third Term']),
    }).strict().parse(req.body);

    const id = schoolId();
    const template = await queryOne(
      'select document_type as "documentType" from document_templates where school_id = $1 and id = $2',
      [id, templateId]
    );
    if (!template) throw httpError(404, 'Document template not found.');
    if (template.documentType !== 'report_card') {
      throw httpError(409, 'PDF preview supports report-card templates only.');
    }

    const version = await queryOne(
      `select definition, status
         from document_template_versions
        where school_id = $1 and template_id = $2 and id = $3`,
      [id, templateId, versionId]
    );
    if (!version) throw httpError(404, 'Template version not found.');

    const definition = validateDefinition(version.definition);
    const data = await buildReportCardData(input);
    let pdf;
    try {
      pdf = await renderPdf(definition, data);
    } catch (error) {
      if (error?.message?.startsWith('The PDFKit fallback currently supports')) {
        throw httpError(422, error.message);
      }
      throw error;
    }

    res.status(200);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="nextech-report-card-preview.pdf"');
    res.setHeader('Cache-Control', 'no-store');
    res.send(pdf);
  });

  router.post('/:templateId/versions/:versionId/publish', async (req, res) => {
    const { templateId, versionId } = z.object({
      templateId: templateIdSchema,
      versionId: templateIdSchema,
    }).parse(req.params);
    const id = schoolId();

    const published = await transaction(async (client) => {
      const template = (await client.query(
        'select id, status from document_templates where school_id = $1 and id = $2 for update',
        [id, templateId]
      )).rows[0];
      if (!template) throw httpError(404, 'Document template not found.');
      if (template.status === 'archived') throw httpError(409, 'Archived templates cannot publish new versions.');

      const version = (await client.query(
        `select id, definition, status
           from document_template_versions
          where school_id = $1 and template_id = $2 and id = $3
          for update`,
        [id, templateId, versionId]
      )).rows[0];
      if (!version) throw httpError(404, 'Template version not found.');
      if (version.status !== 'draft') throw httpError(409, 'Only a draft template version can be published.');

      const definition = validateDefinition(version.definition);
      const result = (await client.query(
        `update document_template_versions
            set status = 'published', published_by = $1, published_at = now()
          where school_id = $2 and template_id = $3 and id = $4 and status = 'draft'
          returning id, version_number as "versionNumber", schema_version as "schemaVersion",
                    definition, status, published_at as "publishedAt"`,
        [req.user.id, id, templateId, versionId]
      )).rows[0];
      await client.query(
        `update document_templates set status = 'active', updated_by = $1, updated_at = now()
          where school_id = $2 and id = $3`,
        [req.user.id, id, templateId]
      );
      return result;
    });

    res.json({ ...published, valid: true });
  });

  router.post('/:templateId/archive', async (req, res) => {
    const { templateId } = z.object({ templateId: templateIdSchema }).parse(req.params);
    const archived = await queryOne(
      `update document_templates
          set status = 'archived', updated_by = $1, updated_at = now()
        where school_id = $2 and id = $3 and status <> 'archived'
        returning id, name, status`,
      [req.user.id, schoolId(), templateId]
    );
    if (!archived) throw httpError(404, 'Document template not found.');
    res.json(archived);
  });

  return router;
}

export default createDocumentTemplatesRouter();
