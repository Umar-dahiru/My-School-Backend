# Nextech SMS — Document Designer Technical Design

**Status:** Target architecture; initial backend template-validation foundation implemented. Template CRUD, persistence/versioning, asset management, preview, and rendering are not yet implemented.  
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

- `GET /api/document-templates`
- `POST /api/document-templates`
- `GET /api/document-templates/:id`
- `POST /api/document-templates/:id/validate`
- `POST /api/document-templates/:id/publish`
- `POST /api/document-templates/:id/versions`
- `GET /api/document-templates/:id/versions`
- `POST /api/documents/render`
- `GET /api/documents/:id`
- `GET /api/documents/:id/pdf`

These are proposed endpoints, not present API routes.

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
