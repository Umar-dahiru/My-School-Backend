import { resolveDocumentTemplate } from './documentBindingResolver.js';

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderText(component) {
  if (!component.visible) return '';
  const style = component.style || {};
  const declarations = [];
  if (style.fontSize !== undefined) declarations.push(`font-size:${style.fontSize}pt`);
  if (style.bold) declarations.push('font-weight:700');
  if (style.italic) declarations.push('font-style:italic');
  if (style.color) declarations.push(`color:${style.color}`);
  if (style.align) declarations.push(`text-align:${style.align}`);
  const styleAttribute = declarations.length ? ` style="${declarations.join(';')} "` : '';
  return `<div data-component-id="${escapeHtml(component.id)}"${styleAttribute}>${escapeHtml(component.resolvedText ?? '')}</div>`;
}

function renderTable(component) {
  const headings = component.columns.map((column) => `<th>${escapeHtml(column.header)}</th>`).join('');
  const rows = component.resolvedRows.map((row) => {
    const cells = component.columns.map((column) => `<td>${escapeHtml(row[column.field] ?? '')}</td>`).join('');
    return `<tr>${cells}</tr>`;
  }).join('');
  const header = component.repeatHeader ? `<thead><tr>${headings}</tr></thead>` : '';
  return `<table data-component-id="${escapeHtml(component.id)}">${header}<tbody>${rows}</tbody></table>`;
}

function renderComponent(component) {
  if (component.type === 'text') return renderText(component);
  if (component.type === 'table') return renderTable(component);
  if (component.type === 'divider') return `<hr data-component-id="${escapeHtml(component.id)}">`;
  if (component.type === 'spacer') return `<div aria-hidden="true" data-component-id="${escapeHtml(component.id)}" style="height:${component.heightMm}mm"></div>`;
  if (component.type === 'image') {
    throw new Error('Document image rendering requires tenant-scoped asset storage.');
  }
  throw new Error('Unsupported document component.');
}

function renderComponents(components) {
  return components.map(renderComponent).join('');
}

/**
 * Render a validated schema-v1 template and its preassembled data to a
 * deterministic HTML document. All user-controlled text is HTML-escaped;
 * CSS is generated only from validated enumerations and numeric style tokens.
 */
export function renderDocumentTemplateHtml(template, data) {
  const resolved = resolveDocumentTemplate(template, data);
  const { page } = resolved;
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Document preview</title>
<style>
@page { size: ${page.size} ${page.orientation}; margin: ${page.margins.top}mm ${page.margins.right}mm ${page.margins.bottom}mm ${page.margins.left}mm; }
* { box-sizing: border-box; }
body { margin: 0; font-family: Arial, sans-serif; color: #111; font-size: 10pt; }
header, footer { width: 100%; }
.document-section { display: grid; grid-template-columns: repeat(var(--section-columns), minmax(0, 1fr)); gap: 8mm; margin: 0 0 6mm; }
.document-section-title { grid-column: 1 / -1; margin: 0 0 2mm; font-size: 12pt; }
table { width: 100%; border-collapse: collapse; }
th, td { border: 1px solid #777; padding: 2mm; text-align: left; vertical-align: top; }
</style>
</head>
<body>
<header>${renderComponents(resolved.header)}</header>
<main>
${resolved.sections.map((section) => `<section class="document-section" data-section-id="${escapeHtml(section.id)}" style="--section-columns:${section.columns}">${section.title ? `<h2 class="document-section-title">${escapeHtml(section.title)}</h2>` : ''}${renderComponents(section.components)}</section>`).join('')}
</main>
<footer>${renderComponents(resolved.footer)}</footer>
</body>
</html>`;
  return html;
}
