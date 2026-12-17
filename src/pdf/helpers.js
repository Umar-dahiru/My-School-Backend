const COLORS = {
  ink: '#172033',
  muted: '#647082',
  border: '#cbd5e1',
  header: '#e8eef5',
  green: '#2f7a5f',
  white: '#ffffff',
  stripe: '#f8fafc',
};

const palette = (doc) => doc._reportTheme || COLORS;

export function box(doc, x, y, width, height, fill = COLORS.white, stroke = COLORS.border) {
  const theme = palette(doc);
  doc.save()
    .fillColor(fill || COLORS.white)
    .strokeColor(stroke || theme.border)
    .lineWidth(0.5)
    .rect(x, y, width, height)
    .fillAndStroke()
    .restore();
}

export function cell(doc, value, x, y, width, height, options = {}) {
  const theme = palette(doc);
  const {
    fill = COLORS.white,
    color = theme.ink,
    bold = false,
    align = 'left',
    size = 9.5,
    padding = 4,
    border = theme.border,
    font = null,
    ellipsis = true,
  } = options;

  // Draw the complete cell before drawing any text. A single fillAndStroke
  // operation keeps borders outside the text rather than striking through it.
  doc.save()
    .fillColor(fill || COLORS.white)
    .strokeColor(border || theme.border)
    .lineWidth(0.5)
    .rect(x, y, width, height)
    .fillAndStroke();

  doc.font(font || (bold ? 'Helvetica-Bold' : 'Helvetica'))
    .fontSize(size)
    .fillColor(color);

  const textY = y + (height - doc.currentLineHeight()) / 2;
  doc.text(String(value ?? '—'), x + padding, textY, {
    width: Math.max(2, width - padding * 2),
    height: height,
    align,
    lineBreak: false,
    ellipsis,
  });
  doc.restore();
}

export function sectionTitle(doc, title, x, y, width, height = 16) {
  const theme = palette(doc);
  box(doc, x, y, width, height, theme.green, theme.border);
  doc.save().font('Helvetica-Bold').fontSize(10.5).fillColor(theme.white);
  const textY = y + (height - doc.currentLineHeight()) / 2;
  doc.text(String(title || '').toUpperCase(), x + 6, textY, {
    width: Math.max(2, width - 12),
    height,
    lineBreak: false,
    ellipsis: true,
  });
  doc.restore();
  return y + height;
}

export function table(doc, columns, rows, x, y, options = {}) {
  const theme = palette(doc);
  const width = options.width || doc.page.width - x - 30;
  const headerHeight = options.headerHeight || 18;
  const rowHeight = options.rowHeight || 20;
  const totalWidth = columns.reduce((sum, column) => sum + column.width, 0);
  const widths = columns.map((column) => width * column.width / totalWidth);
  let xx = x;

  columns.forEach((column, index) => {
    cell(doc, column.label, xx, y, widths[index], headerHeight, {
      fill: theme.header,
      color: theme.ink,
      bold: true,
      align: column.align || 'center',
      size: 9.5,
      padding: 3,
    });
    xx += widths[index];
  });

  let rowY = y + headerHeight;
  rows.forEach((row, rowIndex) => {
    xx = x;
    columns.forEach((column, index) => {
      const value = Array.isArray(row) ? row[index] : row?.[column.key];
      cell(doc, value, xx, rowY, widths[index], rowHeight, {
        fill: rowIndex % 2 === 0 ? theme.stripe : theme.white,
        color: theme.ink,
        bold: Boolean(column.bold),
        align: column.align || (index === 1 ? 'left' : 'center'),
        size: 10,
        padding: index === 1 || index === columns.length - 1 ? 5 : 3,
      });
      xx += widths[index];
    });
    rowY += rowHeight;
  });

  return rowY;
}

export function ensureSpace(doc, needed, options = {}) {
  const top = options.top ?? 30;
  const bottom = options.bottom ?? (doc.page.height - 30);
  const cursor = doc._reportCursorY ?? top;
  if (cursor + needed <= bottom) return cursor;
  doc.addPage({ size: 'A4', margin: 30 });
  doc._reportCursorY = top;
  if (options.continuedTitle) {
    doc.save().font('Helvetica-Bold').fontSize(9.5).fillColor(palette(doc).muted)
      .text(options.continuedTitle, 30, 12, {
        width: doc.page.width - 60,
        align: 'right',
        lineBreak: false,
      }).restore();
  }
  return top;
}

export { COLORS };
