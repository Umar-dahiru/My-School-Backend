import PDFDocument from 'pdfkit';
import { gradeKey } from './grading.js';


// ---------------------------------------------------------------
// Look and feel: plain black and white tables, easy to photocopy.
// ---------------------------------------------------------------
const BLACK = '#000000';
const GREY = '#444444';
const LINE_WIDTH = 0.7;

const MARGIN_SIDE = 40;
const MARGIN_TOP = 32;
const MARGIN_BOTTOM = 32;
const FOOTER_SPACE = 22;

const ROW_HEIGHT = 16;

// The widths add up to the printable width of an A4 page (515 points).
const COLUMNS = [
  { key: 'subject', label: 'Subject', width: 155, align: 'left' },
  { key: 'ca1', label: 'CA1', width: 40, align: 'center' },
  { key: 'ca2', label: 'CA2', width: 40, align: 'center' },
  { key: 'ca3', label: 'CA3', width: 40, align: 'center' },
  { key: 'exam', label: 'Exam', width: 45, align: 'center' },
  { key: 'total', label: 'Total', width: 45, align: 'center' },
  { key: 'grade', label: 'Grade', width: 45, align: 'center' },
  { key: 'remark', label: 'Remark', width: 105, align: 'left' },
];

const TABLE_WIDTH = COLUMNS.reduce((sum, column) => sum + column.width, 0);

// Highest mark for each part (must match the limits in the assessments table).
const MAX_MARKS = { ca1: 10, ca2: 10, ca3: 10, exam: 70, total: 100 };

const FALLBACK_HEADER = { title: 'STUDENT REPORT CARD', motto: '', phone: '', email: '', showLogo: true };


/**
 * 1 -> "1st", 2 -> "2nd", 11 -> "11th" ...
 */
function ordinal(number) {
  const suffixes = ['th', 'st', 'nd', 'rd'];
  const remainder = number % 100;

  return number + (suffixes[(remainder - 20) % 10] || suffixes[remainder] || suffixes[0]);
}


// "2026-12-18" -> "Friday, 18 December 2026". Noon, so the day never shifts with the time zone.
function longDate(value) {
  return new Date(`${value}T12:00:00`).toLocaleDateString('en-GB', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  });
}


// 45000 -> "NGN 45,000.00". (The standard PDF fonts have no naira sign, so NGN is written out.)
function money(amount) {
  return `NGN ${Number(amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}


// ---------------------------------------------------------------
// Small drawing helpers
// ---------------------------------------------------------------
function box(doc, x, y, width, height) {
  doc.lineWidth(LINE_WIDTH).strokeColor(BLACK).rect(x, y, width, height).stroke();
}


// One line of text, vertically centred in a box.
function cellText(doc, text, x, y, width, height, { bold = false, size = 9, align = 'left' } = {}) {
  doc
    .font(bold ? 'Helvetica-Bold' : 'Helvetica')
    .fontSize(size)
    .fillColor(BLACK)
    .text(String(text ?? ''), x + 4, y + (height - size) / 2 + 0.5, {
      width: width - 8,
      align,
      lineBreak: false,
      ellipsis: true,
    });
}


function cell(doc, x, y, width, height, text, options) {
  box(doc, x, y, width, height);
  cellText(doc, text, x, y, width, height, options);
}


/**
 * Draw one student's report card starting on the current page.
 */
function drawCard(doc, school, report, card) {
  const extras = report.extras || {};
  const header = extras.header || FALLBACK_HEADER;
  const period = extras.period || {};
  const fee = extras.fee || {};
  const signature = extras.signature || { name: school.principal || 'The Principal', image: '' };

  const left = doc.page.margins.left;
  const pageWidth = doc.page.width - left - doc.page.margins.right;
  const bottomLimit = doc.page.height - doc.page.margins.bottom - FOOTER_SPACE;

  let y = doc.page.margins.top;

  // Start a new page when the next block would run off the bottom.
  const ensure = (height) => {
    if (y + height > bottomLimit) {
      doc.addPage();
      y = doc.page.margins.top;
    }
  };


  // ---------- Header: logo, school name, motto, address, contacts ----------
  let logoData = null;

  if (header.showLogo && school.logo) {
    try {
      logoData = Buffer.from(school.logo.split(',')[1], 'base64');
      doc.image(logoData, left, y, { fit: [56, 56] });
    } catch {
      logoData = null; // a broken logo should never stop a report card from printing
    }
  }

  // Keep the text centred on the page, clear of the logo.
  const inset = logoData ? 66 : 0;
  const textX = left + inset;
  const textWidth = pageWidth - inset * 2;
  const headerTop = y;

  doc.font('Helvetica-Bold').fontSize(15).fillColor(BLACK)
    .text(String(school.schoolName || '').toUpperCase(), textX, y, { width: textWidth, align: 'center' });
  y = doc.y + 1;

  if (header.motto) {
    doc.font('Helvetica-Oblique').fontSize(9).fillColor(GREY)
      .text(header.motto, textX, y, { width: textWidth, align: 'center' });
    y = doc.y + 1;
  }

  if (school.address) {
    doc.font('Helvetica').fontSize(9).fillColor(GREY)
      .text(school.address, textX, y, { width: textWidth, align: 'center' });
    y = doc.y + 1;
  }

  const contacts = [
    header.phone ? `Tel: ${header.phone}` : '',
    header.email ? `Email: ${header.email}` : '',
  ].filter(Boolean).join('   |   ');

  if (contacts) {
    doc.font('Helvetica').fontSize(9).fillColor(GREY)
      .text(contacts, textX, y, { width: textWidth, align: 'center' });
    y = doc.y + 1;
  }

  y = Math.max(y, headerTop + (logoData ? 58 : 0)) + 5;


  // ---------- Title ----------
  box(doc, left, y, pageWidth, 34);
  doc.font('Helvetica-Bold').fontSize(12).fillColor(BLACK)
    .text(String(header.title || FALLBACK_HEADER.title).toUpperCase(), left, y + 6, {
      width: pageWidth, align: 'center', lineBreak: false,
    });
  doc.font('Helvetica').fontSize(9.5).fillColor(BLACK)
    .text(`${report.term}   |   ${report.year} Session`, left, y + 21, {
      width: pageWidth, align: 'center', lineBreak: false,
    });

  y += 34 + 8;


  // ---------- Student details ----------
  const infoWidths = [85, 172, 85, 173];

  const infoRows = [
    ['Name', card.student.name, 'Admission No.', card.student.admissionNo],
    ['Class', report.class.name, 'Gender', card.student.gender],
  ];

  infoRows.forEach((row) => {
    let x = left;

    row.forEach((text, index) => {
      cell(doc, x, y, infoWidths[index], 18, text ?? '-', { bold: index % 2 === 0 });
      x += infoWidths[index];
    });

    y += 18;
  });

  y += 8;


  // ---------- Scores table ----------
  const drawTableHeader = () => {
    let x = left;

    COLUMNS.forEach((column) => {
      cell(doc, x, y, column.width, ROW_HEIGHT + 2, column.label.toUpperCase(), { bold: true, align: column.align === 'left' ? 'left' : 'center' });
      x += column.width;
    });

    y += ROW_HEIGHT + 2;

    // The highest mark for each part, so parents can read the scores.
    x = left;

    COLUMNS.forEach((column, index) => {
      const text = index === 0 ? 'Maximum marks' : (MAX_MARKS[column.key] ?? '');

      cell(doc, x, y, column.width, ROW_HEIGHT - 2, text, { size: 8, align: column.align });
      x += column.width;
    });

    y += ROW_HEIGHT - 2;
  };

  ensure(ROW_HEIGHT * 4);
  drawTableHeader();

  if (card.records.length === 0) {
    box(doc, left, y, TABLE_WIDTH, 28);
    doc.font('Helvetica-Oblique').fontSize(9.5).fillColor(GREY)
      .text('No assessment records for this term yet.', left, y + 9, { width: TABLE_WIDTH, align: 'center', lineBreak: false });

    y += 28;
  }

  card.records.forEach((record) => {
    if (y + ROW_HEIGHT > bottomLimit) {
      doc.addPage();
      y = doc.page.margins.top;
      drawTableHeader();
    }

    let x = left;

    COLUMNS.forEach((column) => {
      cell(doc, x, y, column.width, ROW_HEIGHT, record[column.key], {
        bold: column.key === 'total',
        align: column.align,
      });

      x += column.width;
    });

    y += ROW_HEIGHT;
  });

  y += 10;


  // ---------- Summary | Attendance | Key to grades (side by side) ----------
  const TITLE_HEIGHT = 16;
  const BODY_HEIGHT = 84;
  const GAP = 5;

  const summaryWidth = 175;
  const attendanceWidth = 160;
  const keyWidth = pageWidth - summaryWidth - attendanceWidth - GAP * 2;

  ensure(TITLE_HEIGHT + BODY_HEIGHT + 10);

  const position = card.position ? `${ordinal(card.position)} of ${card.of}` : 'Not available';
  const attendance = card.attendance;

  // A block of "label | value" rows whose rows share the body height equally.
  const drawPairs = (x, title, rows, width, labelWidth) => {
    cell(doc, x, y, width, TITLE_HEIGHT, title, { bold: true, align: 'center', size: 8.5 });

    const rowHeight = BODY_HEIGHT / rows.length;

    rows.forEach(([label, value, bold], index) => {
      const rowY = y + TITLE_HEIGHT + index * rowHeight;

      cell(doc, x, rowY, labelWidth, rowHeight, label, { size: 8.5 });
      cell(doc, x + labelWidth, rowY, width - labelWidth, rowHeight, value, { bold: bold !== false, size: 9, align: 'center' });
    });
  };

  drawPairs(left, 'SUMMARY', [
    ['Subjects offered', String(card.subjectsCount)],
    ['Overall total', String(card.total)],
    ['Average', card.average == null ? '-' : card.average.toFixed(1)],
    ['Grade', card.grade ? `${card.grade} - ${card.remark}` : '-'],
    ['Position in class', position],
  ], summaryWidth, 95);

  drawPairs(left + summaryWidth + GAP, 'ATTENDANCE', [
    ['Days school opened', attendance ? String(attendance.opened) : '-'],
    ['Days present', attendance ? String(attendance.present) : '-'],
    ['Days absent', attendance ? String(attendance.absent) : '-'],
    ['Attendance (%)', attendance && attendance.percent != null ? `${attendance.percent}%` : '-'],
  ], attendanceWidth, 100);

  // Key to grades
  const keyX = left + summaryWidth + attendanceWidth + GAP * 2;
  const key = gradeKey();
  const keyRowHeight = BODY_HEIGHT / key.length;

  cell(doc, keyX, y, keyWidth, TITLE_HEIGHT, 'KEY TO GRADES', { bold: true, align: 'center', size: 8.5 });

  key.forEach((item, index) => {
    const rowY = y + TITLE_HEIGHT + index * keyRowHeight;

    cell(doc, keyX, rowY, 48, keyRowHeight, item.range, { size: 8.5, align: 'center' });
    cell(doc, keyX + 48, rowY, 28, keyRowHeight, item.grade, { bold: true, size: 9, align: 'center' });
    cell(doc, keyX + 76, rowY, keyWidth - 76, keyRowHeight, item.remark, { size: 8.5 });
  });

  y += TITLE_HEIGHT + BODY_HEIGHT + 8;


  // ---------- Rows with a label on the left and (possibly long) text on the right ----------
  const drawTextRows = (rows, labelWidth, { valueBold = false, size = 9.5 } = {}) => {
    const valueWidth = pageWidth - labelWidth;

    const measured = rows.map(([label, value]) => {
      const text = String(value || '-');

      doc.font(valueBold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size);

      return { label, text, height: Math.max(20, doc.heightOfString(text, { width: valueWidth - 10 }) + 10) };
    });

    ensure(measured.reduce((sum, row) => sum + row.height, 0));

    measured.forEach((row) => {
      box(doc, left, y, labelWidth, row.height);
      box(doc, left + labelWidth, y, valueWidth, row.height);

      doc.font('Helvetica-Bold').fontSize(9).fillColor(BLACK)
        .text(row.label, left + 5, y + 5, { width: labelWidth - 10 });

      doc.font(valueBold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(BLACK)
        .text(row.text, left + labelWidth + 5, y + 5, { width: valueWidth - 10 });

      y += row.height;
    });
  };


  // ---------- Important information for parents ----------
  const notices = [];

  if (period.schoolCloses) {
    notices.push(['School closes on', longDate(period.schoolCloses)]);
  }

  if (period.nextTermBegins) {
    notices.push(['School resumes on', longDate(period.nextTermBegins)]);
  }

  if (fee.amount != null || fee.note) {
    const feeText = [fee.amount != null ? money(fee.amount) : '', fee.note].filter(Boolean).join('\n');

    notices.push([`Next term school fees (${report.class.level})`, feeText]);
  }

  if (period.notice) {
    notices.push(['Notice to parents', period.notice]);
  }

  if (notices.length > 0) {
    ensure(20 + notices.length * 20);

    // The heading row
    box(doc, left, y, pageWidth, 18);
    cellText(doc, 'IMPORTANT INFORMATION FOR PARENTS / GUARDIANS', left, y, pageWidth, 18, { bold: true, align: 'center', size: 9 });
    y += 18;

    drawTextRows(notices, 170, { valueBold: true, size: 10 });

    y += 8;
  }


  // ---------- Comments ----------
  drawTextRows([
    ["Class teacher's comment", card.teacherComment],
    ["Principal's comment", card.principalComment],
  ], 130);

  y += 4;

  if (report.pendingSubjects && report.pendingSubjects.length > 0) {
    ensure(20);

    doc.font('Helvetica-Oblique').fontSize(8.5).fillColor(GREY)
      .text(`Results for ${report.pendingSubjects.join(', ')} are awaiting approval and are not shown.`, left, y, { width: pageWidth });

    y = doc.y + 6;
  }


  // ---------- Principal's signature (one signature, chosen by the pupil's level) ----------
  const signatureWidth = 200;
  const signatureX = left + pageWidth - signatureWidth;

  ensure(78);

  y += 2;

  if (signature.image) {
    try {
      const imageData = Buffer.from(signature.image.split(',')[1], 'base64');

      doc.image(imageData, signatureX, y, { fit: [signatureWidth, 44], align: 'center', valign: 'bottom' });
    } catch {
      // a broken signature file leaves a blank space to sign by hand
    }
  }

  y += 46;

  doc.moveTo(signatureX, y).lineTo(signatureX + signatureWidth, y)
    .lineWidth(LINE_WIDTH).strokeColor(BLACK).stroke();

  doc.font('Helvetica-Bold').fontSize(9.5).fillColor(BLACK)
    .text(signature.name || 'The Principal', signatureX, y + 4, { width: signatureWidth, align: 'center', lineBreak: false });

  doc.font('Helvetica').fontSize(9).fillColor(GREY)
    .text('Principal', signatureX, y + 17, { width: signatureWidth, align: 'center', lineBreak: false });


  // ---------- Footer ----------
  const printedOn = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

  doc.font('Helvetica').fontSize(8).fillColor(GREY)
    .text(`Generated on ${printedOn}`, left, doc.page.height - 26, {
      width: pageWidth,
      align: 'center',
      lineBreak: false,
    });
}


/**
 * Stream a PDF to the browser. Each student starts on a new page.
 *
 * school  - { schoolName, address, principal, logo }
 * report  - the class report (class, year, term, extras ...)
 * cards   - one or more student cards from the class report
 */
export function streamReportPdf(res, { school, report, cards, fileName }) {
  const safeName = fileName.replace(/[^\w\- ]+/g, '').trim() || 'report-card';

  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: MARGIN_TOP, bottom: MARGIN_BOTTOM, left: MARGIN_SIDE, right: MARGIN_SIDE },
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
