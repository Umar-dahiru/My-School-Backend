// Shared pieces for the school's PDFs: header with logo, tables, page numbers.

export const GREEN = '#0f6b5c';
export const GREY = '#555555';
export const LINE = '#c9d3cf';
export const LIGHT = '#eef5f3';


export function safeFileName(text) {
  return String(text).replace(/[^\w\- ]+/g, '').trim() || 'document';
}


/**
 * School logo (if any), school name, address, a title and a subtitle.
 * Returns the y position to continue drawing from.
 */
export function drawSchoolHeader(doc, school, title, subtitle) {
  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;
  let y = doc.page.margins.top;

  if (school.logo) {
    try {
      const imageData = Buffer.from(school.logo.split(',')[1], 'base64');

      doc.image(imageData, left + width / 2 - 24, y, { fit: [48, 48] });
      y += 54;
    } catch {
      // a broken logo should never stop a PDF from printing
    }
  }

  doc.font('Helvetica-Bold').fontSize(17).fillColor(GREEN)
    .text(school.schoolName, left, y, { width, align: 'center' });
  y = doc.y + 2;

  if (school.address) {
    doc.font('Helvetica').fontSize(10).fillColor(GREY)
      .text(school.address, left, y, { width, align: 'center' });
    y = doc.y + 4;
  }

  doc.font('Helvetica-Bold').fontSize(13).fillColor('#000000')
    .text(title, left, y + 4, { width, align: 'center' });
  y = doc.y + 2;

  if (subtitle) {
    doc.font('Helvetica').fontSize(10).fillColor(GREY)
      .text(subtitle, left, y, { width, align: 'center' });
    y = doc.y;
  }

  y += 8;
  doc.moveTo(left, y).lineTo(left + width, y).lineWidth(1.5).strokeColor(GREEN).stroke();

  return y + 14;
}


/**
 * A green section title. Returns the next y position.
 */
export function drawSectionTitle(doc, text, y) {
  const left = doc.page.margins.left;

  if (y > doc.page.height - doc.page.margins.bottom - 80) {
    doc.addPage();
    y = doc.page.margins.top;
  }

  doc.font('Helvetica-Bold').fontSize(12).fillColor(GREEN).text(text, left, y);

  return doc.y + 6;
}


/**
 * A simple table that continues on a new page when it runs out of room.
 *   columns - [{ label, width, align }]   (widths add up to the page width)
 *   rows    - arrays of text, one per column
 * Returns the next y position.
 */
export function drawTable(doc, { columns, rows, y }) {
  const left = doc.page.margins.left;
  const rowHeight = 20;
  const tableWidth = columns.reduce((sum, column) => sum + column.width, 0);
  const bottomLimit = doc.page.height - doc.page.margins.bottom - 10;

  function header(at) {
    doc.rect(left, at, tableWidth, rowHeight + 2).fill(GREEN);

    let x = left;

    columns.forEach((column) => {
      doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(9)
        .text(column.label, x + 5, at + 7, { width: column.width - 10, align: column.align || 'left', lineBreak: false });
      x += column.width;
    });

    return at + rowHeight + 2;
  }

  y = header(y);

  if (rows.length === 0) {
    doc.font('Helvetica-Oblique').fontSize(10).fillColor(GREY)
      .text('No data yet.', left, y + 6, { width: tableWidth, align: 'center' });

    return y + 30;
  }

  rows.forEach((row, index) => {
    if (y + rowHeight > bottomLimit) {
      doc.addPage();
      y = header(doc.page.margins.top);
    }

    if (index % 2 === 1) {
      doc.rect(left, y, tableWidth, rowHeight).fill(LIGHT);
    }

    let x = left;

    columns.forEach((column, columnIndex) => {
      doc.fillColor('#000000').font('Helvetica').fontSize(9.5)
        .text(String(row[columnIndex] ?? ''), x + 5, y + 6, {
          width: column.width - 10,
          align: column.align || 'left',
          lineBreak: false,
          ellipsis: true,
        });
      x += column.width;
    });

    doc.moveTo(left, y + rowHeight).lineTo(left + tableWidth, y + rowHeight)
      .lineWidth(0.5).strokeColor(LINE).stroke();

    y += rowHeight;
  });

  return y + 16;
}


/**
 * Add "Page 1 of 3" to every page. Call just before doc.end()
 * (the document must be created with bufferPages: true).
 */
export function addPageNumbers(doc) {
  const range = doc.bufferedPageRange();

  for (let index = 0; index < range.count; index += 1) {
    doc.switchToPage(range.start + index);

    const left = doc.page.margins.left;
    const width = doc.page.width - left - doc.page.margins.right;
    const bottomMargin = doc.page.margins.bottom;

    doc.page.margins.bottom = 0; // stops the footer from starting a new page

    doc.font('Helvetica').fontSize(8).fillColor(GREY)
      .text(`Page ${index + 1} of ${range.count}`, left, doc.page.height - 30, {
        width,
        align: 'center',
        lineBreak: false,
      });

    doc.page.margins.bottom = bottomMargin;
  }
}
