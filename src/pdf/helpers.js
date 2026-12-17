const COLORS = { ink: '#172033', muted: '#647082', border: '#cbd5e1', header: '#e8eef5', green: '#2f7a5f', white: '#ffffff' };
const palette = doc => doc._reportTheme || COLORS;

export function box(doc, x, y, width, height, fill = null, stroke = COLORS.border) {
  if (fill) doc.save().fillColor(fill).rect(x, y, width, height).fill().restore();
  if (stroke) doc.save().lineWidth(0.55).strokeColor(stroke).rect(x, y, width, height).stroke().restore();
}

export function cell(doc, value, x, y, width, height, options = {}) {
  const theme = palette(doc);
  const { fill = null, color = theme.ink, bold = false, align = 'left', size = 7.5, padding = 4, border = theme.border } = options;
  box(doc, x, y, width, height, fill, border);
  doc.save().font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(color)
    .text(String(value ?? '—'), x + padding, y + 2, {
      width: Math.max(2, width - padding * 2),
      height: Math.max(2, height - 4),
      align, ellipsis: true, lineBreak: false, baseline: 'middle'
    }).restore();
}

export function sectionTitle(doc, title, x, y, width, compact = false) {
  const theme = palette(doc);
  const height = compact ? 17 : 19;
  const style = theme.style || 'classic';
  const label = String(title).toUpperCase();
  if (style === 'minimal') {
    doc.save().strokeColor(theme.green).lineWidth(0.8).moveTo(x, y + height - 1).lineTo(x + width, y + height - 1).stroke()
      .font('Helvetica-Bold').fontSize(compact ? 7.2 : 8).fillColor(theme.ink)
      .text(label, x + 2, y + 4, { width: width - 4, height: height - 6, ellipsis: true, lineBreak: false }).restore();
  } else if (style === 'ledger') {
    doc.save().fillColor(theme.header).strokeColor(theme.green).lineWidth(0.9).rect(x, y, width, height).fillAndStroke()
      .font('Helvetica-Bold').fontSize(compact ? 7.2 : 8).fillColor(theme.ink)
      .text(label, x + 6, y + 4, { width: width - 12, height: height - 6, ellipsis: true, lineBreak: false }).restore();
  } else if (style === 'nursery') {
    doc.save().fillColor(theme.header).roundedRect(x, y, width, height, 5).fill()
      .font('Helvetica-Bold').fontSize(compact ? 7.2 : 8).fillColor(theme.green)
      .text(label, x + 7, y + 4, { width: width - 14, height: height - 6, ellipsis: true, lineBreak: false }).restore();
  } else {
    doc.save().fillColor(theme.green).rect(x, y, width, height).fill()
      .font('Helvetica-Bold').fontSize(compact ? 7.2 : 8).fillColor(theme.white)
      .text(label, x + 6, y + 4, { width: width - 12, height: height - 6, ellipsis: true, lineBreak: false })
      .restore();
  }
  return y + height;
}

export function ensureSpace(doc, needed, options = {}) {
  const top = options.top ?? 36;
  const bottom = options.bottom ?? (doc.page.height - 36);
  const cursor = doc._reportCursorY ?? top;
  if (cursor + needed <= bottom) return cursor;
  doc.addPage({ size: 'A4', margin: 36 });
  doc._reportCursorY = top;
  if (options.continuedTitle) {
    doc.save().font('Helvetica-Bold').fontSize(7).fillColor(palette(doc).muted)
      .text(options.continuedTitle, 36, 20, { width: doc.page.width - 72, align: 'right' }).restore();
  }
  return top;
}

export function table(doc, columns, rows, x, y, options = {}) {
  const theme = palette(doc);
  const width = options.width ?? doc.page.width - x - 36;
  const rowHeight = options.rowHeight ?? 18;
  const headerHeight = options.headerHeight ?? 21;
  const compact = Boolean(options.compact);
  const widths = columns.map(column => column.width * width / columns.reduce((sum, item) => sum + item.width, 0));
  const drawHeader = () => {
    let xx = x;
    columns.forEach((column, index) => {
      cell(doc, column.label, xx, y, widths[index], headerHeight, {
        fill: theme.green, color: theme.white, bold: true, align: column.align || 'center',
        size: compact ? 6.4 : 7, padding: 2, border: theme.green
      });
      xx += widths[index];
    });
    y += headerHeight;
  };
  drawHeader();
  rows.forEach((row, rowIndex) => {
    if (y + rowHeight > doc.page.height - 42) {
      doc.addPage({ size: 'A4', margin: 36 });
      y = 36;
      doc._reportCursorY = y;
      doc.save().font('Helvetica-Bold').fontSize(7).fillColor(theme.muted)
        .text('SUBJECT RESULTS — CONTINUED', x, 20, { width, align: 'right' }).restore();
      drawHeader();
    }
    let xx = x;
    columns.forEach((column, index) => {
      const value = Array.isArray(row) ? row[index] : row[column.key];
      cell(doc, value, xx, y, widths[index], rowHeight, {
        fill: rowIndex % 2 === 0 ? '#f8fafc' : theme.white,
        bold: Boolean(column.bold), align: column.align || 'left',
        size: compact ? 6.2 : (index === columns.length - 1 ? 6.4 : 7), padding: 2
      });
      xx += widths[index];
    });
    y += rowHeight;
  });
  doc._reportCursorY = y;
  return y;
}

export { COLORS };
