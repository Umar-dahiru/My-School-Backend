import PDFDocument from 'pdfkit';


// ---------------------------------------------------------------
// Look and feel
// ---------------------------------------------------------------
const GREEN = '#0f6b5c';
const LIGHT = '#eef5f3';
const GREY = '#555555';
const LINE = '#c9d3cf';

const ROW_HEIGHT = 20;

// The widths add up to the printable width of an A4 page (515 points).
const COLUMNS = [
  { key: 'subject', label: 'Subject', width: 150, align: 'left' },
  { key: 'ca1', label: 'CA1', width: 40, align: 'center' },
  { key: 'ca2', label: 'CA2', width: 40, align: 'center' },
  { key: 'ca3', label: 'CA3', width: 40, align: 'center' },
  { key: 'exam', label: 'Exam', width: 45, align: 'center' },
  { key: 'total', label: 'Total', width: 45, align: 'center' },
  { key: 'grade', label: 'Grade', width: 45, align: 'center' },
  { key: 'remark', label: 'Remark', width: 110, align: 'left' },
];

const TABLE_WIDTH = COLUMNS.reduce((sum, column) => sum + column.width, 0);


/**
 * 1 -> "1st", 2 -> "2nd", 11 -> "11th" ...
 */
function ordinal(number) {
  const suffixes = ['th', 'st', 'nd', 'rd'];
  const remainder = number % 100;

  return number + (suffixes[(remainder - 20) % 10] || suffixes[remainder] || suffixes[0]);
}


/**
 * Draw the green heading row of the scores table. Returns the next y position.
 */
function drawTableHeader(doc, left, y) {
  doc.rect(left, y, TABLE_WIDTH, ROW_HEIGHT + 2).fill(GREEN);

  let x = left;

  for (const column of COLUMNS) {
    doc
      .fillColor('#ffffff')
      .font('Helvetica-Bold')
      .fontSize(9)
      .text(column.label, x + 5, y + 7, {
        width: column.width - 10,
        align: column.align,
        lineBreak: false,
      });

    x += column.width;
  }

  return y + ROW_HEIGHT + 2;
}


/**
 * Draw one student's report card on the current page.
 */
function drawCard(doc, school, report, card) {
  const left = doc.page.margins.left;
  const pageWidth = doc.page.width - left - doc.page.margins.right;
  const bottomLimit = doc.page.height - doc.page.margins.bottom;

  let y = doc.page.margins.top;

  // ---------- School logo ----------
  if (school.logo) {
    try {
      const imageData = Buffer.from(school.logo.split(',')[1], 'base64');

      doc.image(imageData, left + pageWidth / 2 - 24, y, { fit: [48, 48] });
      y += 54;
    } catch {
      // a broken logo should never stop a report card from printing
    }
  }

  // ---------- Heading ----------
  doc
    .font('Helvetica-Bold')
    .fontSize(19)
    .fillColor(GREEN)
    .text(school.schoolName, left, y, { width: pageWidth, align: 'center' });

  y = doc.y + 2;

  if (school.address) {
    doc
      .font('Helvetica')
      .fontSize(10)
      .fillColor(GREY)
      .text(school.address, left, y, { width: pageWidth, align: 'center' });

    y = doc.y + 6;
  }

  doc
    .font('Helvetica-Bold')
    .fontSize(13)
    .fillColor('#000000')
    .text('STUDENT REPORT CARD', left, y, { width: pageWidth, align: 'center' });

  y = doc.y + 2;

  doc
    .font('Helvetica')
    .fontSize(10)
    .fillColor(GREY)
    .text(`${report.term}  |  ${report.year} Session`, left, y, { width: pageWidth, align: 'center' });

  y = doc.y + 8;

  doc.moveTo(left, y).lineTo(left + pageWidth, y).lineWidth(1.5).strokeColor(GREEN).stroke();
  y += 12;


  // ---------- Student details ----------
  const details = [
    ['Name', card.student.name],
    ['Admission no.', card.student.admissionNo],
    ['Class', report.class.name],
    ['Gender', card.student.gender],
  ];

  doc.roundedRect(left, y, pageWidth, 58, 4).lineWidth(0.8).strokeColor(LINE).stroke();

  details.forEach(([label, value], index) => {
    const x = left + 12 + (index % 2) * (pageWidth / 2);
    const rowY = y + 12 + Math.floor(index / 2) * 22;

    doc.font('Helvetica-Bold').fontSize(9).fillColor(GREY)
      .text(`${label}:`, x, rowY, { width: 80, lineBreak: false });

    doc.font('Helvetica').fontSize(10).fillColor('#000000')
      .text(String(value ?? '-'), x + 82, rowY - 1, { width: pageWidth / 2 - 100, lineBreak: false, ellipsis: true });
  });

  y += 74;


  // ---------- Scores table ----------
  y = drawTableHeader(doc, left, y);

  if (card.records.length === 0) {
    doc.font('Helvetica-Oblique').fontSize(10).fillColor(GREY)
      .text('No assessment records for this term yet.', left, y + 8, { width: TABLE_WIDTH, align: 'center' });

    y += 34;
  }

  card.records.forEach((record, index) => {
    // Start a new page if a very long list would run into the summary area.
    if (y + ROW_HEIGHT > bottomLimit - 230) {
      doc.addPage();
      y = drawTableHeader(doc, left, doc.page.margins.top);
    }

    if (index % 2 === 1) {
      doc.rect(left, y, TABLE_WIDTH, ROW_HEIGHT).fill(LIGHT);
    }

    let x = left;

    for (const column of COLUMNS) {
      doc
        .fillColor('#000000')
        .font(column.key === 'total' ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(9.5)
        .text(String(record[column.key]), x + 5, y + 6, {
          width: column.width - 10,
          align: column.align,
          lineBreak: false,
          ellipsis: true,
        });

      x += column.width;
    }

    doc.moveTo(left, y + ROW_HEIGHT).lineTo(left + TABLE_WIDTH, y + ROW_HEIGHT)
      .lineWidth(0.5).strokeColor(LINE).stroke();

    y += ROW_HEIGHT;
  });

  y += 16;


  // ---------- Summary boxes ----------
  const position = card.position ? `${ordinal(card.position)} of ${card.of}` : 'Not available';
  const averageText = card.average == null ? '-' : `${card.average.toFixed(1)}${card.grade ? ` (${card.grade})` : ''}`;

  const summary = [
    ['Subjects', String(card.subjectsCount)],
    ['Overall total', String(card.total)],
    ['Average', averageText],
    ['Position', position],
  ];

  const boxWidth = (pageWidth - 3 * 8) / 4;

  summary.forEach(([label, value], index) => {
    const x = left + index * (boxWidth + 8);

    doc.roundedRect(x, y, boxWidth, 44, 4).lineWidth(0.8).strokeColor(GREEN).stroke();
    doc.font('Helvetica').fontSize(8.5).fillColor(GREY)
      .text(label, x, y + 8, { width: boxWidth, align: 'center', lineBreak: false });
    doc.font('Helvetica-Bold').fontSize(12).fillColor('#000000')
      .text(value, x + 4, y + 23, { width: boxWidth - 8, align: 'center', lineBreak: false, ellipsis: true });
  });

  y += 62;


  // ---------- Comments ----------
  const comments = [
    ["Class teacher's comment", card.teacherComment],
    ["Principal's comment", card.principalComment],
  ];

  for (const [label, text] of comments) {
    doc.font('Helvetica-Bold').fontSize(10).fillColor('#000000')
      .text(`${label}:`, left, y, { width: pageWidth });

    doc.font('Helvetica').fontSize(10).fillColor('#222222')
      .text(text || '-', left, doc.y + 2, { width: pageWidth });

    y = doc.y + 12;
  }


  // ---------- Next term and notes ----------
  if (report.nextTermBegins) {
    // Noon, so the day never shifts with the time zone.
    const when = new Date(`${report.nextTermBegins}T12:00:00`).toLocaleDateString('en-GB', {
      weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
    });

    doc.font('Helvetica-Bold').fontSize(10).fillColor('#000000')
      .text('Next term begins: ', left, y, { width: pageWidth, continued: true })
      .font('Helvetica').text(when);

    y = doc.y + 8;
  }

  if (report.pendingSubjects && report.pendingSubjects.length > 0) {
    doc.font('Helvetica-Oblique').fontSize(8.5).fillColor(GREY)
      .text(`Results for ${report.pendingSubjects.join(', ')} are awaiting approval and are not shown.`, left, y, { width: pageWidth });

    y = doc.y + 8;
  }


  // ---------- Signatures ----------
  y += 24;

  const signatureWidth = 190;

  [
    ["Class teacher's signature", left],
    ["Principal's signature", left + pageWidth - signatureWidth],
  ].forEach(([label, x]) => {
    doc.moveTo(x, y).lineTo(x + signatureWidth, y).lineWidth(0.8).strokeColor('#000000').stroke();
    doc.font('Helvetica').fontSize(9).fillColor(GREY)
      .text(label, x, y + 4, { width: signatureWidth, align: 'center', lineBreak: false });
  });


  // ---------- Footer ----------
  const printedOn = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

  doc.font('Helvetica').fontSize(8).fillColor(GREY)
    .text(`Generated on ${printedOn}`, left, doc.page.height - 58, {
      width: pageWidth,
      align: 'center',
      lineBreak: false,
    });
}


/**
 * Stream a PDF to the browser. Each student starts on a new page.
 *
 * school  - { schoolName, address, principal }
 * report  - the class report (class, year, term, ...)
 * cards   - one or more student cards from the class report
 */
export function streamReportPdf(res, { school, report, cards, fileName }) {
  const safeName = fileName.replace(/[^\w\- ]+/g, '').trim() || 'report-card';

  const doc = new PDFDocument({
    size: 'A4',
    margin: 40,
    info: {
      Title: `Report card - ${safeName}`,
      Author: school.schoolName,
    },
  });

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${safeName}.pdf"`);
  res.setHeader('Cache-Control', 'no-store');

  doc.pipe(res);

  cards.forEach((card, index) => {
    if (index > 0) {
      doc.addPage();
    }

    drawCard(doc, school, report, card);
  });

  doc.end();
}
