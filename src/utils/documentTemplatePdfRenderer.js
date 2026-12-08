import PDFDocument from 'pdfkit';
import { resolveDocumentTemplate } from './documentBindingResolver.js';

const MM_TO_POINTS = 72 / 25.4;
const MAX_PDF_TEXT_LENGTH = 4000;

function fontFor(style = {}) {
  if (style.bold && style.italic) return 'Helvetica-BoldOblique';
  if (style.bold) return 'Helvetica-Bold';
  if (style.italic) return 'Helvetica-Oblique';
  return 'Helvetica';
}

function textValue(value) {
  const text = String(value ?? '');
  if (text.length > MAX_PDF_TEXT_LENGTH) {
    throw new RangeError(`PDF text content exceeds the ${MAX_PDF_TEXT_LENGTH}-character limit.`);
  }
  return text;
}

function contentWidth(doc) {
  return doc.page.width - doc.page.margins.left - doc.page.margins.right;
}

function contentBottom(doc) {
  return doc.page.height - doc.page.margins.bottom;
}

function ensureSpace(doc, height) {
  const available = contentBottom(doc) - doc.y;
  if (height > contentBottom(doc) - doc.page.margins.top) {
    throw new RangeError('A document component is taller than the printable page area.');
  }
  if (available < height) doc.addPage();
}

function renderText(doc, component) {
  if (!component.visible) return;
  const style = component.style || {};
  const size = style.fontSize || 10;
  const font = fontFor(style);
  doc.font(font).fontSize(size).fillColor(style.color || '#111111');
  const width = contentWidth(doc);
  ensureSpace(doc, size * 1.5);
  doc.text(textValue(component.resolvedText), {
    width,
    align: style.align || 'left',
    lineGap: 0,
  });
  doc.moveDown(0.25);
}

function columnWidths(columns, totalWidth) {
  const specified = columns.map((column) => column.widthPercent);
  const explicitTotal = specified.reduce((sum, value) => sum + (value || 0), 0);
  const missing = specified.filter((value) => value === undefined).length;
  const remaining = missing ? Math.max(1, 100 - explicitTotal) / missing : 0;
  const percentages = specified.map((value) => value === undefined ? remaining : value);
  const sum = percentages.reduce((total, value) => total + value, 0);
  return percentages.map((value) => totalWidth * value / sum);
}

function drawTableRow(doc, columns, widths, values, header = false) {
  const font = header ? 'Helvetica-Bold' : 'Helvetica';
  const fontSize = header ? 8 : 8.5;
  const padding = 4;
  doc.font(font).fontSize(fontSize);
  const heights = values.map((value, index) => doc.heightOfString(textValue(value), {
    width: Math.max(1, widths[index] - padding * 2),
    lineGap: 0,
  }));
  const rowHeight = Math.max(18, ...heights.map((height) => height + padding * 2));
  if (rowHeight > contentBottom(doc) - doc.page.margins.top) {
    throw new RangeError('A document table row is taller than the printable page area.');
  }

  const xStart = doc.page.margins.left;
  const y = doc.y;
  let x = xStart;
  values.forEach((value, index) => {
    const width = widths[index];
    doc.save();
    doc.rect(x, y, width, rowHeight)
      .fillColor(header ? '#eeeeee' : '#ffffff')
      .fill();
    doc.rect(x, y, width, rowHeight)
      .lineWidth(0.5)
      .strokeColor('#777777')
      .stroke();
    doc.font(font).fontSize(fontSize).fillColor('#111111')
      .text(textValue(value), x + padding, y + padding, {
        width: Math.max(1, width - padding * 2),
        lineGap: 0,
      });
    doc.restore();
    x += width;
  });
  doc.y = y + rowHeight;
  return rowHeight;
}

function renderTable(doc, component) {
  const width = contentWidth(doc);
  const widths = columnWidths(component.columns, width);
  const headings = component.columns.map((column) => column.header);
  const rows = component.resolvedRows || [];

  const drawHeader = () => drawTableRow(doc, component.columns, widths, headings, true);
  if (component.repeatHeader) {
    ensureSpace(doc, 20);
    drawHeader();
  }

  for (const row of rows) {
    const values = component.columns.map((column) => row[column.field] ?? '');
    doc.font('Helvetica').fontSize(8.5);
    const estimated = Math.max(18, ...values.map((value, index) => (
      doc.heightOfString(textValue(value), {
        width: Math.max(1, widths[index] - 8),
        lineGap: 0,
      }) + 8
    )));
    if (contentBottom(doc) - doc.y < estimated) {
      doc.addPage();
      if (component.repeatHeader) drawHeader();
    }
    drawTableRow(doc, component.columns, widths, values, false);
  }
  doc.moveDown(0.35);
}

function renderComponent(doc, component) {
  if (component.type === 'text') return renderText(doc, component);
  if (component.type === 'table') return renderTable(doc, component);
  if (component.type === 'divider') {
    ensureSpace(doc, 12);
    const y = doc.y + 4;
    doc.moveTo(doc.page.margins.left, y)
      .lineTo(doc.page.width - doc.page.margins.right, y)
      .lineWidth(0.6)
      .strokeColor('#777777')
      .stroke();
    doc.y = y + 8;
    return;
  }
  if (component.type === 'spacer') {
    const height = component.heightMm * MM_TO_POINTS;
    ensureSpace(doc, height);
    doc.y += height;
    return;
  }
  if (component.type === 'image') {
    throw new Error('Document image rendering requires tenant-scoped asset storage.');
  }
  throw new Error('Unsupported document component.');
}

function renderComponents(doc, components) {
  for (const component of components) renderComponent(doc, component);
}

/**
 * Render a validated schema-v1 template to PDF using the existing PDFKit
 * dependency. This fallback intentionally supports one-column sections and
 * text/table/divider/spacer components only; image and multi-column layouts
 * require the later tenant-asset/Chromium renderer milestone.
 */
export async function renderDocumentTemplatePdf(templateInput, data) {
  const template = resolveDocumentTemplate(templateInput, data);
  if (template.sections.some((section) => section.columns !== 1)) {
    throw new Error('The PDFKit fallback currently supports one-column sections only.');
  }
  const components = [
    ...template.header,
    ...template.sections.flatMap((section) => section.components),
    ...template.footer,
  ];
  if (components.some((component) => component.type === 'image')) {
    throw new Error('Document image rendering requires tenant-scoped asset storage.');
  }

  const margins = Object.fromEntries(
    Object.entries(template.page.margins).map(([key, value]) => [key, value * MM_TO_POINTS])
  );
  const doc = new PDFDocument({
    size: template.page.size,
    layout: template.page.orientation,
    margins: {
      top: margins.top,
      right: margins.right,
      bottom: margins.bottom,
      left: margins.left,
    },
    compress: true,
  });
  doc.info.Title = 'Nextech SMS Document';
  doc.info.Author = 'Nextech SMS';

  return new Promise((resolve, reject) => {
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(chunks)));

    try {
      renderComponents(doc, template.header);
      for (const section of template.sections) {
        if (section.title) {
          doc.font('Helvetica-Bold').fontSize(12).fillColor('#111111');
          ensureSpace(doc, 18);
          doc.text(section.title, { width: contentWidth(doc) });
          doc.moveDown(0.2);
        }
        renderComponents(doc, section.components);
        doc.moveDown(0.35);
      }
      renderComponents(doc, template.footer);
      doc.end();
    } catch (error) {
      doc.destroy(error);
      reject(error);
    }
  });
}
