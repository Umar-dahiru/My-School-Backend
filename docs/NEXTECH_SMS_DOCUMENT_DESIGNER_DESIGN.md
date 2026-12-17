# Nextech SMS — Document Designer Technical Design

**Status:** Backend template lifecycle, safe data binding, HTML preview, and PDFKit one-column report-card preview implemented. Tenant asset storage, full Chromium rendering, and generated-document history remain unfinished.  
**Initial scope:** Report cards and school academic documents.

## 1. Goals

Provide each school with a visual document-template editor and a secure rendering pipeline. Templates must be editable without allowing arbitrary code execution or cross-tenant data access.

## 2. Core entities

Proposed tenant-owned records:
- `document_templates`: stable template identity, school ID, name, document type, status, active published version.
- `document_template_versions`: immutable version number, validated JSON definition, schema version, creator, publication metadata.
- `document_template_assets`: tenant-scoped logo, signature, stamp, and other uploaded assets.
- `generated_documents`: school ID, document type, entity references, template version ID, generation status, output asset, generated-by, timestamps.
- `document_render_jobs`: tenant ID, template version, input entity IDs, status, retry metadata, and result reference.

Use composite tenant-aware constraints for every school-owned relationship.

## 3. Template document model

A template is a validated JSON document, not executable JavaScript. It should describe:
- Page size and orientation.
- Margins and print-safe area.
- Header/footer and branding.
- Sections, columns, tables, labels, text, and image placements.
- Typography, spacing, alignment, and supported style tokens.
- Data-binding keys from an approved registry.
- Conditional visibility using a restricted declarative expression format.
- Page-break and overflow rules.

Each template JSON document must declare a schema version. Validate it before saving, publishing, and rendering. Reject unknown component types, unknown binding keys, invalid asset references, and unsupported style values.

## 4. Approved data-binding registry

Bindings should be explicit identifiers such as:
- School name, address, phone, logo.
- Student name, admission number, class, section.
- Academic year and term.
- Subject name, CA scores, exam score, total, grade, remarks.
- Attendance summary.
- Approved development/behavioral ratings.
- Teacher/head-teacher/principal display names and approved signature assets.

The renderer resolves bindings from server-side tenant-scoped queries. The template must never supply SQL or arbitrary field paths.

## 5. Editing and publishing lifecycle

```mermaid
stateDiagram-v2
    [*] --> draft
    draft --> validated
    validated --> draft
    validated --> published
    published --> archived
    published --> draft: create new version
```

- Draft versions may be edited.
- Validation checks schema, bindings, assets, and layout constraints.
- Published versions are immutable.
- Editing a published template creates a new draft version.
- A generated document records the exact published version used.
- Historical PDFs remain associated with their original template version.

## 6. Rendering pipeline

1. Authorize the requesting user and school.
2. Load the published template version belonging to that school or an explicitly shared platform template.
3. Validate the document type and entity IDs belong to the same school.
4. Resolve approved data bindings using tenant-scoped services.
5. Resolve only authorized tenant assets.
6. Render sanitized HTML/CSS.
7. Render PDF using Puppeteer/Chromium.
8. Validate output and store the PDF as a tenant-owned asset.
9. Record template version, input entity IDs, actor, and generation time.
10. Return/download only after tenant authorization is rechecked.

PDFKit remains a fallback during migration until the Chromium renderer is validated for print accuracy and operational reliability.

## 7. Security controls

- No arbitrary JavaScript, eval, inline event handlers, or executable template expressions.
- No arbitrary SQL or user-defined joins.
- Strict JSON schema validation and size limits.
- HTML sanitization and a restrictive renderer environment.
- No remote URL fetches from untrusted template content.
- Tenant-scoped asset storage and download authorization.
- Isolated rendering workers with resource/time limits.
- Prevent path traversal and untrusted file types.
- Verify all student/class/template IDs belong to the same tenant.
- Log publish, archive, and generation events.

## 8. Proposed API surface

- `GET /api/document-templates` — implemented
- `POST /api/document-templates` — implemented
- `GET /api/document-templates/:templateId` — implemented
- `PUT /api/document-templates/:templateId/versions/:versionId` — implemented for drafts only
- `POST /api/document-templates/:templateId/versions` — implemented to branch from the latest published version
- `POST /api/document-templates/:templateId/versions/:versionId/validate` — implemented
- `POST /api/document-templates/:templateId/versions/:versionId/preview` — implemented for sample HTML preview
- `POST /api/document-templates/:templateId/versions/:versionId/preview/report-card` — implemented with official tenant-scoped report data
- `POST /api/document-templates/:templateId/versions/:versionId/preview/report-card.pdf` — implemented as an in-memory PDFKit preview; no generated-document record is stored
- `POST /api/document-templates/:templateId/versions/:versionId/publish` — implemented
- `POST /api/document-templates/:templateId/archive` — implemented
- `POST /api/documents/render`, document retrieval, and PDF download — not implemented

Template APIs require the `document_designer` entitlement and school administrator role.

## 9. Acceptance tests

- A school cannot read or edit another school's template or assets.
- Published template versions cannot be modified.
- Unknown bindings and arbitrary code are rejected.
- A report cannot combine a template from School A with a student from School B.
- A generated PDF retains the exact template version ID.
- Historical PDFs remain accessible according to school permissions.
- Renderer failure does not publish a partial/corrupt document.
- Large or malicious template payloads are rejected safely.


## 10. Initial implementation milestone — declarative template validator

The backend now includes `src/utils/documentTemplate.js` as a pure validation boundary for future template APIs.

- Requires schema version 1 and an explicit page size, orientation, and bounded margins.
- Allows only the declared text, image, table, divider, and spacer component types.
- Restricts text bindings to the approved `DOCUMENT_BINDINGS` registry and table rows to `results.subjects`.
- Restricts table fields, typography, alignment, and colors to explicit enumerations/ranges.
- Rejects unknown object properties, unsupported components, arbitrary HTML/CSS/JavaScript fields, and arbitrary binding paths.
- Enforces unique element IDs, a 200-component limit, and a 100 KiB serialized payload limit.
- Supports an explicit tenant asset allowlist when validating image components.

This validator does not load templates, verify tenant ownership from PostgreSQL, publish immutable versions, resolve student data, sanitize/render HTML, or generate PDFs. Those remain separate implementation milestones. The API must pass a school-scoped asset allowlist after querying authorized assets; the validator's optional allowlist is not a substitute for authorization.


## 11. Backend template lifecycle API milestone

- Added the canonical `document_designer` feature key and route mapping.
- Added school-scoped template creation, listing, detail retrieval, draft-version editing, validation, publication, new-version creation, and archive endpoints.
- Published versions cannot be edited through the API. The publication transaction locks the parent template and target version and rejects archived templates.
- Added a staged migration for tenant-owned templates and version records, composite template/school foreign keys, RLS policies, and a database trigger preventing updates/deletes of published versions.
- Image components are rejected by the API until a tenant-scoped asset registry/upload path can supply an authorized asset allowlist. The schema validator's optional allowlist is always supplied by this API.
- The migration is staged only and has not been executed. CRUD/publish HTTP tests are added; CI verification is pending. No renderer, PDF output, asset upload, or generated-document storage is included in this milestone.


## 12. CI verification — template lifecycle API

- GitHub Actions run 357 completed successfully: JavaScript syntax validation passed and `npm test` reported 47 passed, 0 failed.
- The five document-template HTTP tests cover school-admin creation, validation and publication, immutable published versions/new draft creation, inactive entitlement denial, and rejection of image components before tenant asset storage is available.
- Tests use an injected in-memory database adapter. They do not verify PostgreSQL RLS, composite foreign keys, trigger behaviour, rollback, or real concurrent publication.
- The document designer migration passed the disposable PostgreSQL 16 CI migration suite but remains unapplied to staging, existing school databases, and production. The document designer is not yet a complete end-user feature because tenant asset management, visual editor UI, complete data resolution, browser preview, production PDF rendering, and generated-document storage remain unfinished.


## Safe document binding resolution milestone — 8 December 2026

- Added a pure resolver for the existing schema-v1 approved binding registry. It resolves text values, visibility conditions, and approved subject-table fields from a preassembled data object.
- Property traversal uses own properties only; no dynamic code, expressions, database queries, or arbitrary property paths are evaluated. Non-scalar text/table values are rejected, and subject-table output is capped at 1,000 rows.
- The resolver is not a tenant authorization boundary: its caller must assemble data using tenant-scoped, authorized queries. It does not render or sanitize HTML, load assets, or generate PDFs.
- Added unit tests for scalar and table resolution, inherited-property rejection, visibility rules, malformed values, and row limits. These tests are committed for CI; no local repository suite or PostgreSQL test has been run in this environment.
- Asset upload remains blocked until a real storage provider and tenant-scoped upload contract are selected. No fake metadata-only upload endpoint was added.


## Safe HTML preview renderer milestone — 8 December 2026

- Added deterministic HTML rendering for validated schema-v1 templates after approved binding resolution.
- Literal and bound text, table headers, and table cells are HTML-escaped. Page size/orientation/margins and typography are emitted only from schema-validated values; no template-supplied HTML, CSS, JavaScript, or URL is executed.
- Visibility conditions, text, tables, dividers, and spacers render. Image components fail closed until tenant-scoped asset storage and authorized asset loading exist.
- Added tests for XSS payload escaping, validated style/page tokens, table output, visibility handling, and image rejection. The renderer produces HTML only; no browser preview endpoint, PDF generation, or document-history persistence is included.


## Authenticated sample preview API — 8 December 2026

- Added a school-admin-only preview endpoint under the existing document-designer entitlement gate. It loads a specific template version using school, template, and version identifiers in the query predicate.
- The endpoint renders representative sample values only and labels the response as sample data; it does not query or expose real student records.
- Tenant-scoped lookup, draft preview, and not-found behaviour have HTTP-level tests. The route returns HTML inside JSON for a future editor iframe; the frontend preview UI is not yet integrated.
- This is a layout preview, not an official report output. Real document generation still requires tenant-authorized data assembly, asset storage, and PDF/history workflows.


## Tenant-authorized report-card data assembly — 8 December 2026

- Added a report-card document data adapter that reuses the existing report calculation, approval requirement, class roster, attendance, and report extras logic. The adapter maps the selected student's official report into the schema's approved binding structure.
- Added a school-admin-only report-card preview endpoint. It requires class, student, academic year, and term; checks that the template is a report-card template; and loads the template version with current-school predicates before rendering.
- The route uses the existing report builder, which scopes class/student/report records to the active school. It does not accept arbitrary caller-supplied student data.
- Added unit tests for the report-to-binding mapper and HTTP tests for tenant-scoped template lookup, official data assembly delegation, and rejection of other document types. These tests use an injected report-data builder; they do not validate live PostgreSQL queries or cross-school RLS.
- The development.behaviour binding remains blank because the existing report model does not define a single canonical behaviour aggregate. Punctuality uses the saved affective rating when present. This mapping must not invent or reinterpret school assessment traits.


## CI verification — report-card preview integration — 8 December 2026

- GitHub Actions run 395 passed JavaScript syntax validation and the complete test suite: 69 passed, 0 failed.
- The new tests cover the report-card binding mapper, tenant-scoped template lookup, delegation to the official report builder, and rejection of non-report-card templates.
- HTTP tests inject the report builder and do not execute report SQL. The report-data assembler reuses existing source queries, but PostgreSQL/RLS and two-school integration tests remain outstanding.
- No database connection, migration, seed, or deployment was performed.


## 13. PDFKit fallback and report-card PDF preview — 8 December 2026

- Added `src/utils/documentTemplatePdfRenderer.js`, a PDFKit fallback renderer that uses the validated schema-v1 template and the existing approved binding resolver.
- Supports A4, Letter, and Legal pages; portrait/landscape; configured margins; text styling; tables with repeated headers; dividers; and spacing. Oversized text is rejected instead of silently truncated.
- The fallback explicitly rejects image components until tenant-scoped asset storage exists and rejects multi-column sections rather than silently changing their layout. It is not a substitute for the planned Puppeteer/Chromium renderer.
- Added a tenant-scoped `POST /api/document-templates/:templateId/versions/:versionId/preview/report-card.pdf` endpoint. It uses the official report-card data assembler, returns a no-store PDF response, and does not persist a generated-document record.
- Added PDF renderer tests and HTTP tests for PDF preview, document-type checks, asset rejection, multi-column rejection, and approved binding enforcement.
- GitHub Actions run 560 passed syntax validation and all 110 automated tests (110 passed, 0 failed).
- No database, migration, or deployment operation was performed. Asset upload, multi-column/asset rendering, generated-document history, and final Chromium print-accuracy validation remain outstanding.
