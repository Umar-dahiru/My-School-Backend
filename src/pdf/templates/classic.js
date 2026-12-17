import { box, cell, sectionTitle, table, COLORS } from '../helpers.js';

const PAGE = { width: 595.28, height: 841.89, margin: 30 };
const M = PAGE.margin;
const CONTENT_WIDTH = PAGE.width - M * 2;
const FOOTER_Y = PAGE.height - M - 16;
const SECTION_H = 16;
const TABLE_HEADER_H = 18;
const SUBJECT_COLUMNS = [
  { key: 'number', label: 'No', width: 28, align: 'center' },
  { key: 'subject', label: 'Subject', width: 150, align: 'left' },
  { key: 'ca1', label: 'CA1', width: 40, align: 'center' },
  { key: 'ca2', label: 'CA2', width: 40, align: 'center' },
  { key: 'ca3', label: 'CA3', width: 40, align: 'center' },
  { key: 'exam', label: 'Exam', width: 46, align: 'center' },
  { key: 'total', label: 'Total', width: 46, align: 'center' },
  { key: 'grade', label: 'Grade', width: 44, align: 'center' },
  { key: 'remark', label: 'Remark', width: 101, align: 'left' },
];
const GRADE_ROWS = [
  ['80-100', 'A', 'Excellent'],
  ['70-79', 'B', 'Very Good'],
  ['60-69', 'C', 'Good'],
  ['50-59', 'D', 'Credit'],
  ['40-49', 'E', 'Pass'],
  ['0-39', 'F', 'Fail'],
];

const colors = (doc) => doc._reportTheme || COLORS;
const dash = (value) => value === null || value === undefined || value === '' ? '—' : String(value);
const dateText = (value) => {
  const date = value ? new Date(value) : new Date();
  const valid = Number.isNaN(date.getTime()) ? new Date() : date;
  return valid.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Africa/Lagos',
  });
};

function drawText(doc, value, x, y, width, height, options = {}) {
  const {
    size = 9.5,
    color = colors(doc).ink,
    bold = false,
    italic = false,
    align = 'left',
    lineBreak = false,
    ellipsis = false,
  } = options;
  doc.save()
    .font(italic ? 'Helvetica-Oblique' : (bold ? 'Helvetica-Bold' : 'Helvetica'))
    .fontSize(size)
    .fillColor(color)
    .text(String(value ?? ''), x, y, {
      width,
      height,
      align,
      lineBreak,
      ellipsis,
    })
    .restore();
}

function drawHeader(doc, data) {
  const school = data.school || {};
  const logo = school.logoBuffer || null;
  const logoWidth = logo ? 52 : 0;
  const nameX = M + logoWidth;
  const nameWidth = CONTENT_WIDTH - logoWidth;
  const name = school.name || 'School';

  if (logo) {
    try {
      doc.image(logo, M, M, { fit: [44, 44] });
    } catch (error) {
      console.warn(JSON.stringify({ event: 'report_pdf_logo_skipped', message: error?.message || 'Invalid logo image' }));
    }
  }

  doc.save().font('Helvetica-Bold').fontSize(16).fillColor(colors(doc).ink);
  const nameHeight = doc.heightOfString(name, {
    width: Math.max(80, nameWidth - 8),
    align: 'center',
    lineGap: 0,
  });
  doc.text(name, nameX, M, {
    width: nameWidth,
    align: 'center',
    lineGap: 0,
  });
  doc.restore();

  // Prefer the school's configured address; use the default location only
  // when the address is empty. This prevents "Nigerian Yola" being printed twice.
  const subtitle = school.address || 'Nigerian Yola';
  const subtitleY = M + Math.max(19, nameHeight) + 2;
  drawText(doc, subtitle, nameX, subtitleY, nameWidth, 12, {
    size: 9.5,
    color: colors(doc).muted,
    align: 'center',
  });

  const titleY = subtitleY + 14;
  box(doc, M, titleY, CONTENT_WIDTH, 27, colors(doc).header, colors(doc).border);
  drawText(doc, data.reportTitle || 'STUDENT REPORT CARD', M + 6, titleY + 2, CONTENT_WIDTH - 12, 16, {
    size: 14,
    bold: true,
    align: 'center',
  });
  drawText(doc, (data.term || 'Term') + ' · ' + (data.session || '') + ' Session', M + 6, titleY + 17, CONTENT_WIDTH - 12, 9, {
    size: 9.5,
    color: colors(doc).muted,
    align: 'center',
  });

  return titleY + 32;
}

function infoCell(doc, label, value, x, y, width, height, options = {}) {
  box(doc, x, y, width, height, colors(doc).white, colors(doc).border);
  drawText(doc, label, x + 5, y + 2, width - 10, 9, {
    size: 8.5,
    color: colors(doc).muted,
  });
  drawText(doc, dash(value), x + 5, y + 11, width - 10, height - 12, {
    size: 10.5,
    bold: true,
    ellipsis: options.ellipsis !== false,
    lineBreak: Boolean(options.lineBreak),
  });
}

function drawStudentInfo(doc, data, y) {
  y = sectionTitle(doc, 'Student Information', M, y, CONTENT_WIDTH, SECTION_H);
  const student = data.student || {};
  const nameHeight = 28;
  const detailHeight = 22;
  infoCell(doc, 'Student Name', student.name || '—', M, y, CONTENT_WIDTH, nameHeight, {
    ellipsis: false,
    lineBreak: true,
  });

  const columns = [
    { label: 'Admission No.', value: student.admissionNo, ratio: 0.24 },
    { label: 'Gender', value: student.gender, ratio: 0.14 },
    { label: 'Class / Level', value: [student.className, student.level].filter(Boolean).join(' · '), ratio: 0.23 },
    { label: 'Class Position', value: data.classPosition || 'Pending', ratio: 0.16 },
    { label: 'Promotion', value: data.promotion, ratio: 0.23 },
  ];
  let x = M;
  columns.forEach((column) => {
    const width = CONTENT_WIDTH * column.ratio;
    infoCell(doc, column.label, column.value, x, y + nameHeight, width, detailHeight);
    x += width;
  });
  return y + nameHeight + detailHeight + 4;
}

function attendanceRows(data) {
  const attendance = data.attendance || {};
  return [
    ['Days school opened', attendance.opened],
    ['Present', attendance.present],
    ['Late', attendance.late],
    ['Absent', attendance.absent],
    ['Attendance %', attendance.percent == null ? '—' : String(attendance.percent) + '%'],
    ['Status', attendance.status || 'Not available'],
  ];
}

function drawAttendance(doc, rows, x, y, width) {
  const labelWidth = width * 0.62;
  const valueWidth = width - labelWidth;
  const rowH = 13.5;
  rows.forEach((row, index) => {
    const yy = y + index * rowH;
    cell(doc, row[0], x, yy, labelWidth, rowH, {
      fill: index % 2 === 0 ? colors(doc).stripe : colors(doc).white,
      size: 9.5,
      padding: 4,
    });
    cell(doc, dash(row[1]), x + labelWidth, yy, valueWidth, rowH, {
      fill: index % 2 === 0 ? colors(doc).stripe : colors(doc).white,
      size: 9.5,
      bold: true,
      align: 'center',
      padding: 3,
    });
  });
}

function drawGradeKey(doc, x, y, width) {
  const widths = [width * 0.31, width * 0.18, width * 0.51];
  let xx = x;
  ['Range', 'Grade', 'Remark'].forEach((label, index) => {
    cell(doc, label, xx, y, widths[index], 13.5, {
      fill: colors(doc).header,
      size: 9.5,
      bold: true,
      align: index === 2 ? 'left' : 'center',
      padding: 3,
    });
    xx += widths[index];
  });
  GRADE_ROWS.forEach((row, rowIndex) => {
    xx = x;
    row.forEach((value, index) => {
      cell(doc, value, xx, y + 13.5 + rowIndex * 11.25, widths[index], 11.25, {
        fill: rowIndex % 2 === 0 ? colors(doc).stripe : colors(doc).white,
        size: 9.5,
        bold: index === 1,
        align: index === 2 ? 'left' : 'center',
        padding: 3,
      });
      xx += widths[index];
    });
  });
}

function drawAttendanceAndGrades(doc, data, layout, y) {
  const showAttendance = layout.attendanceSummary !== false;
  const showGrades = layout.gradeKey !== false;
  if (!showAttendance && !showGrades) return y;

  const gap = showAttendance && showGrades ? 8 : 0;
  const width = (CONTENT_WIDTH - gap) / (showAttendance && showGrades ? 2 : 1);
  const leftX = M;
  const rightX = M + width + gap;

  if (showAttendance) sectionTitle(doc, 'Attendance Summary', leftX, y, width, SECTION_H);
  if (showGrades) sectionTitle(doc, 'Key to Grades', showAttendance ? rightX : leftX, y, width, SECTION_H);

  if (showAttendance) drawAttendance(doc, attendanceRows(data), leftX, y + SECTION_H, width);
  if (showGrades) drawGradeKey(doc, showAttendance ? rightX : leftX, y + SECTION_H, width);

  return y + SECTION_H + 81 + 4;
}

function performanceItems(summary) {
  return [
    ['Subjects offered', summary.totalSubjects],
    ['Subjects with results', summary.withResults],
    ['Subjects passed', summary.passed],
    ['Subjects failed', summary.failed],
    ['Overall total', summary.overallTotal],
    ['Average', summary.average],
    ['Grade', summary.grade],
    ['Position in class', summary.position],
  ];
}

function drawPerformance(doc, data, y) {
  y = sectionTitle(doc, 'Subject Performance Summary', M, y, CONTENT_WIDTH, SECTION_H);
  const items = performanceItems(data.summary || {});
  const half = CONTENT_WIDTH / 2;
  const rowH = 13.5;
  const labelWidth = half * 0.47;
  const valueWidth = half - labelWidth;

  items.forEach(([label, value], index) => {
    const row = index % 4;
    const column = Math.floor(index / 4);
    const x = M + column * half;
    const yy = y + row * rowH;
    cell(doc, label, x, yy, labelWidth, rowH, {
      fill: colors(doc).header,
      size: 9.5,
      padding: 4,
    });
    cell(doc, dash(value), x + labelWidth, yy, valueWidth, rowH, {
      fill: colors(doc).white,
      size: 9.5,
      bold: true,
      padding: 4,
      ellipsis: false,
    });
  });

  y += 4 * rowH;
  if (data.summary?.hasIncompleteResults) {
    drawText(
      doc,
      'Pending: results are incomplete, some subjects have no scores yet.',
      M,
      y + 1,
      CONTENT_WIDTH,
      11,
      { size: 8.5, color: colors(doc).muted, italic: true },
    );
    y += 11;
  }
  return y + 4;
}

function commentText(doc, value, x, y, width, height) {
  const text = String(value || '').trim();
  if (!text) return;
  drawText(doc, text, x + 5, y + 4, width - 10, height - 8, {
    size: 8.5,
    color: colors(doc).ink,
    lineBreak: true,
  });
}

function drawCommentColumn(doc, { title, comment, signature, x, y, width, date }) {
  const titleEnd = sectionTitle(doc, title, x, y, width, SECTION_H);
  const boxH = 48;
  box(doc, x, titleEnd, width, boxH, colors(doc).white, colors(doc).border);
  commentText(doc, comment, x, titleEnd, width, boxH);

  const signY = titleEnd + boxH + 3;
  const dateWidth = 88;
  const lineStart = x + 4;
  const lineEnd = x + width - dateWidth - 8;
  if (signature) {
    try {
      doc.image(signature, lineStart + 4, signY - 2, { fit: [72, 14] });
    } catch (error) {
      console.warn(JSON.stringify({ event: 'report_pdf_signature_skipped', message: error?.message || 'Invalid signature image' }));
    }
  }
  doc.save().lineWidth(0.5).strokeColor(colors(doc).border)
    .moveTo(lineStart, signY + 14).lineTo(lineEnd, signY + 14).stroke().restore();
  drawText(doc, title === 'Class Teacher’s Comment' ? 'Class Teacher Signature' : 'Principal Signature',
    lineStart, signY + 15, lineEnd - lineStart, 10, {
      size: 8.5,
      color: colors(doc).muted,
    });
  cell(doc, 'Date: ' + date, x + width - dateWidth, signY + 1, dateWidth, 21, {
    fill: colors(doc).white,
    size: 8.5,
    color: colors(doc).muted,
    align: 'center',
    padding: 3,
  });
}

function drawComments(doc, data, layout, y) {
  const showTeacher = layout.classTeacherComment !== false;
  const showPrincipal = layout.principalComment !== false || layout.principalSignature !== false;
  if (!showTeacher && !showPrincipal) return y;

  const gap = showTeacher && showPrincipal ? 8 : 0;
  const width = (CONTENT_WIDTH - gap) / (showTeacher && showPrincipal ? 2 : 1);
  if (showTeacher) {
    drawCommentColumn(doc, {
      title: 'Class Teacher’s Comment',
      comment: data.teacherComment,
      signature: data.teacherSignatureBuffer,
      x: M,
      y,
      width,
      date: data.dateIssued,
    });
  }
  if (showPrincipal) {
    drawCommentColumn(doc, {
      title: 'Principal’s Comment',
      comment: data.principalComment,
      signature: data.principalSignatureBuffer,
      x: showTeacher ? M + width + gap : M,
      y,
      width,
      date: data.dateIssued,
    });
  }
  return y + SECTION_H + 48 + 24 + 4;
}

function drawFooter(doc) {
  const y = doc.page.height - M - 16;
  doc.save().lineWidth(0.8).strokeColor(colors(doc).green)
    .moveTo(M, y - 4).lineTo(doc.page.width - M, y - 4).stroke().restore();
  drawText(doc, 'Together for a Brighter Future', M, y, CONTENT_WIDTH, 12, {
    size: 8.5,
    color: colors(doc).muted,
    italic: true,
    align: 'center',
  });
}

function drawContinuationHeading(doc, data) {
  drawText(doc, 'STUDENT REPORT CARD — CONTINUED', M, M, CONTENT_WIDTH, 13, {
    size: 10.5,
    color: colors(doc).muted,
    bold: true,
    align: 'right',
  });
  drawText(doc, (data.student?.name || 'Student') + ' · ' + (data.student?.className || ''),
    M, M + 14, CONTENT_WIDTH, 13, {
      size: 9.5,
      color: colors(doc).ink,
      bold: true,
    });
  return M + 32;
}

function reservedAfterTable(data, layout) {
  const attendance = layout.attendanceSummary !== false || layout.gradeKey !== false;
  const performance = layout.subjectSummary !== false;
  const comments = layout.classTeacherComment !== false
    || layout.principalComment !== false
    || layout.principalSignature !== false;
  let height = 0;
  if (attendance) height += SECTION_H + 81 + 4;
  if (performance) height += SECTION_H + 54 + (data.summary?.hasIncompleteResults ? 11 : 0) + 4;
  if (comments) height += SECTION_H + 48 + 24 + 4;
  return height;
}

function calculateRowHeight(data, layout, startY, count, includeSummary) {
  const afterTable = includeSummary ? reservedAfterTable(data, layout) : 0;
  const subjectTitleAndHeader = SECTION_H + TABLE_HEADER_H;
  const available = FOOTER_Y - startY - subjectTitleAndHeader - afterTable;
  const raw = count > 0 ? available / count : 20;
  return Math.max(20, Math.min(26, raw));
}

function subjectRows(data) {
  return (Array.isArray(data.subjects) ? data.subjects : []).map((subject, index) => ({
    number: index + 1,
    subject: dash(subject?.subject),
    ca1: dash(subject?.ca1),
    ca2: dash(subject?.ca2),
    ca3: dash(subject?.ca3),
    exam: dash(subject?.exam),
    total: dash(subject?.total),
    grade: dash(subject?.grade),
    remark: dash(subject?.remark),
  }));
}

function drawSubjectPage(doc, data, rows, startY, rowHeight, continuation = false) {
  let y = startY;
  if (continuation) y = drawContinuationHeading(doc, data);
  y = sectionTitle(doc, continuation ? 'Subject Results — Continued' : 'Subject Results', M, y, CONTENT_WIDTH, SECTION_H);
  return table(doc, SUBJECT_COLUMNS, rows, M, y, {
    width: CONTENT_WIDTH,
    headerHeight: TABLE_HEADER_H,
    rowHeight,
  });
}

function drawSummaryAndComments(doc, data, layout, y) {
  const showAttendance = layout.attendanceSummary !== false;
  const showGrades = layout.gradeKey !== false;
  if (showAttendance || showGrades) y = drawAttendanceAndGrades(doc, data, layout, y);
  if (layout.subjectSummary !== false) y = drawPerformance(doc, data, y);
  y = drawComments(doc, data, layout, y);
  return y;
}

export default function drawClassic(doc, data = {}, options = {}) {
  const layout = options.layout || {};
  if (options.theme) doc._reportTheme = options.theme;
  if (!doc._reportCursorY) doc._reportCursorY = M;

  let y = doc._reportCursorY;
  if (layout.header !== false) y = drawHeader(doc, data);
  if (layout.studentInfo !== false) y = drawStudentInfo(doc, data, y);

  const rows = subjectRows(data);
  const showSubjects = layout.subjectResults !== false && rows.length > 0;
  const chunks = [];
  if (showSubjects) {
    if (rows.length <= 15) {
      chunks.push(rows);
    } else {
      for (let index = 0; index < rows.length; index += 15) {
        chunks.push(rows.slice(index, index + 15));
      }
    }
  } else {
    chunks.push([]);
  }

  if (chunks.length === 1) {
    if (showSubjects) {
      const rowHeight = calculateRowHeight(data, layout, y, chunks[0].length, true);
      y = drawSubjectPage(doc, data, chunks[0], y, rowHeight, false);
      y += 4;
    }
    y = drawSummaryAndComments(doc, data, layout, y);
    doc._reportCursorY = y;
    drawFooter(doc);
    return;
  }

  // More than 15 subjects: the first page is reserved for the first 15 rows.
  // Each continuation page repeats the subject heading and column header.
  chunks.forEach((chunk, index) => {
    if (index > 0) {
      doc.addPage({ size: 'A4', margin: M });
      y = M;
    }
    const finalChunk = index === chunks.length - 1;
    const continuation = index > 0;
    const measuredStartY = continuation ? y + 32 : y;
    const rowHeight = calculateRowHeight(data, layout, measuredStartY, chunk.length, finalChunk);
    y = drawSubjectPage(doc, data, chunk, y, rowHeight, continuation);
    y += 4;
    if (finalChunk) y = drawSummaryAndComments(doc, data, layout, y);
    doc._reportCursorY = y;
    drawFooter(doc);
  });
}
