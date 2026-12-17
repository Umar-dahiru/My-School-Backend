import { box, cell, sectionTitle, table, ensureSpace, COLORS } from '../helpers.js';

const M = 36;
const PAGE_WIDTH = 595.28;
const CONTENT_WIDTH = PAGE_WIDTH - M * 2;
const colors = doc => doc._reportTheme || COLORS;
const dash = value => value === null || value === undefined || value === '' ? '—' : String(value);
const dateText = value => {
  const date = value ? new Date(value) : new Date();
  return Number.isNaN(date.getTime()) ? new Date().toLocaleDateString('en-GB') : date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' });
};

function drawHeader(doc, data, compact) {
  const top = doc._reportCursorY || M;
  const logo = data.school.logoPath;
  let logoWidth = 0;
  if (logo && typeof logo === 'string' && logo.startsWith('data:image/')) {
    try {
      const buffer = Buffer.from(logo.split(',')[1], 'base64');
      doc.image(buffer, M, top, { fit: [48, 48] });
      logoWidth = 56;
    } catch { /* optional school logo */ }
  }
  const name = data.school.name || 'School';
  const nameX = M + logoWidth;
  const nameWidth = CONTENT_WIDTH - logoWidth;
  doc.font('Helvetica-Bold').fontSize(compact ? 13 : 15).fillColor(colors(doc).ink);
  const nameHeight = doc.heightOfString(name, { width: nameWidth - 8, align: 'center', lineGap: 1 });
  doc.text(name, nameX, top, { width: nameWidth, height: 40, align: 'center', lineGap: 1, ellipsis: true });
  const subtitleY = top + Math.max(30, Math.min(42, nameHeight + 2));
  doc.font('Helvetica').fontSize(8).fillColor(colors(doc).muted)
    .text('Nigerian Yola', nameX, subtitleY, { width: nameWidth, align: 'center' });
  doc.font('Helvetica').fontSize(7).fillColor(colors(doc).muted)
    .text(data.school.address || '', nameX, subtitleY + 11, { width: nameWidth, align: 'center', height: 14, ellipsis: true });
  let y = Math.max(top + 55, subtitleY + 25);
  box(doc, M, y, CONTENT_WIDTH, compact ? 34 : 38, colors(doc).header, colors(doc).border);
  doc.font('Helvetica-Bold').fontSize(compact ? 11 : 12).fillColor(colors(doc).ink)
    .text('STUDENT REPORT CARD', M + 6, y + 5, { width: CONTENT_WIDTH - 12, align: 'center' });
  doc.font('Helvetica').fontSize(8).fillColor(colors(doc).muted)
    .text(`${data.term} · ${data.session} Session`, M + 6, y + 21, { width: CONTENT_WIDTH - 12, align: 'center' });
  doc._reportCursorY = y + (compact ? 42 : 46);
}

function drawStudentInfo(doc, data, compact) {
  const fields = [
    ['Student Name', data.student.name], ['Admission No.', data.student.admissionNo],
    ['Gender', data.student.gender], ['Class / Section', data.student.className],
    ['Education Level', data.student.level], ['Class Position', data.classPosition],
    ['Promotion', data.promotion], ['Total Students in Class', data.classSize]
  ];
  let y = sectionTitle(doc, 'Student Information', M, doc._reportCursorY, CONTENT_WIDTH, compact);
  const colWidth = CONTENT_WIDTH / 4;
  const rowHeight = compact ? 25 : 29;
  fields.forEach(([label, value], index) => {
    const row = Math.floor(index / 4);
    const col = index % 4;
    const x = M + col * colWidth;
    const yy = y + row * rowHeight;
    box(doc, x, yy, colWidth, rowHeight, row % 2 === 0 ? '#f8fafc' : colors(doc).white, colors(doc).border);
    doc.font('Helvetica').fontSize(compact ? 5.8 : 6.3).fillColor(colors(doc).muted)
      .text(label, x + 4, yy + 4, { width: colWidth - 8, height: 8, ellipsis: true });
    doc.font('Helvetica-Bold').fontSize(compact ? 6.4 : 7.2).fillColor(colors(doc).ink)
      .text(dash(value), x + 4, yy + 13, { width: colWidth - 8, height: rowHeight - 15, ellipsis: true });
  });
  doc._reportCursorY = y + rowHeight * 2 + (compact ? 5 : 7);
}

function drawAttendanceAndGrades(doc, data, compact, layout = {}) {
  const gap = 8;
  const colWidth = (CONTENT_WIDTH - gap) / 2;
  let y = ensureSpace(doc, 120, { continuedTitle: 'REPORT SUMMARY' });
  const leftX = M;
  const rightX = M + colWidth + gap;
  const headingH = sectionTitle(doc, 'Attendance Summary', leftX, y, colWidth, compact);
  sectionTitle(doc, 'Key to Grades', rightX, y, colWidth, compact);
  const attendance = data.attendance || {};
  const attendanceRows = layout.attendanceSummary === false ? [] : [
    ['Days school opened', attendance.opened], ['Present', attendance.present], ['Late', attendance.late],
    ['Absent', attendance.absent], ['Attendance %', attendance.percent == null ? '—' : `${attendance.percent}%`],
    ['Status', attendance.status]
  ];
  const gradeRows = layout.gradeKey === false ? [] : (data.gradeKey || []);
  if (!attendanceRows.length && !gradeRows.length) return;
  const rowHeight = compact ? 13 : 15;
  const rowCount = Math.max(attendanceRows.length, gradeRows.length);
  for (let i = 0; i < rowCount; i += 1) {
    const yy = headingH + i * rowHeight;
    const a = attendanceRows[i] || ['', ''];
    const g = gradeRows[i] || {};
    cell(doc, a[0], leftX, yy, colWidth * 0.62, rowHeight, { size: compact ? 5.8 : 6.3, padding: 3 });
    cell(doc, dash(a[1]), leftX + colWidth * 0.62, yy, colWidth * 0.38, rowHeight, { size: compact ? 5.8 : 6.3, bold: true, padding: 3 });
    cell(doc, g.range ? `${g.range} ${g.grade}` : '', rightX, yy, colWidth * 0.52, rowHeight, { size: compact ? 5.8 : 6.3, bold: true, padding: 3 });
    cell(doc, g.label || '', rightX + colWidth * 0.52, yy, colWidth * 0.48, rowHeight, { size: compact ? 5.6 : 6, padding: 3 });
  }
  doc._reportCursorY = headingH + rowCount * rowHeight + (compact ? 5 : 7);
}

function drawPerformance(doc, data, compact) {
  let y = ensureSpace(doc, 90, { continuedTitle: 'SUBJECT PERFORMANCE SUMMARY' });
  y = sectionTitle(doc, 'Subject Performance Summary', M, y, CONTENT_WIDTH, compact);
  const summary = data.summary || {};
  const rows = [
    ['Total subjects', summary.totalSubjects], ['Subjects passed', summary.passed],
    ['Subjects failed', summary.failed], ['Overall total', summary.overallTotal],
    ['Average', summary.average], ['Grade', summary.grade], ['Position in class', summary.position]
  ];
  const rowHeight = compact ? 13 : 15;
  const leftW = CONTENT_WIDTH * 0.34;
  rows.forEach(([label, value], index) => {
    const row = index < 4 ? index : index - 4;
    const col = index < 4 ? 0 : 1;
    const x = M + col * (CONTENT_WIDTH / 2);
    const yy = y + row * rowHeight;
    cell(doc, label, x, yy, leftW, rowHeight, { fill: colors(doc).header, size: compact ? 5.8 : 6.2, padding: 3 });
    cell(doc, dash(value), x + leftW, yy, CONTENT_WIDTH / 2 - leftW, rowHeight, { bold: true, size: compact ? 5.8 : 6.2, padding: 3 });
  });
  doc._reportCursorY = y + 4 * rowHeight + (compact ? 5 : 7);
}

function drawComments(doc, data, compact) {
  const gap = 10;
  const colWidth = (CONTENT_WIDTH - gap) / 2;
  let y = ensureSpace(doc, 92, { continuedTitle: 'COMMENTS AND SIGNATURES' });
  const headerY = sectionTitle(doc, 'Class Teacher’s Comment', M, y, colWidth, compact);
  sectionTitle(doc, 'Principal’s Comment', M + colWidth + gap, y, colWidth, compact);
  const boxHeight = compact ? 58 : 64;
  box(doc, M, headerY, colWidth, boxHeight, colors(doc).white, colors(doc).border);
  box(doc, M + colWidth + gap, headerY, colWidth, boxHeight, colors(doc).white, colors(doc).border);
  doc.font('Helvetica').fontSize(compact ? 6 : 6.8).fillColor(colors(doc).ink)
    .text(dash(data.teacherComment), M + 5, headerY + 5, { width: colWidth - 10, height: 22, ellipsis: true });
  doc.font('Helvetica').fontSize(compact ? 6 : 6.8).fillColor(colors(doc).ink)
    .text(dash(data.principalComment), M + colWidth + gap + 5, headerY + 5, { width: colWidth - 10, height: 22, ellipsis: true });
  const signY = headerY + boxHeight - 24;
  const drawSignature = (source, x) => {
    if (!source || typeof source !== 'string' || !source.startsWith('data:image/')) return;
    try { doc.image(Buffer.from(source.split(',')[1], 'base64'), x + 6, signY - 5, { fit: [72, 16] }); } catch { /* optional signature image */ }
  };
  drawSignature(data.teacherSignature, M + 5);
  drawSignature(data.principalSignature, M + colWidth + gap + 5);
  doc.moveTo(M + 5, signY + 12).lineTo(M + colWidth - 5, signY + 12).lineWidth(0.6).strokeColor(colors(doc).border).stroke();
  doc.moveTo(M + colWidth + gap + 5, signY + 12).lineTo(M + 2 * colWidth + gap - 5, signY + 12).lineWidth(0.6).strokeColor(colors(doc).border).stroke();
  doc.font('Helvetica').fontSize(5.8).fillColor(colors(doc).muted)
    .text('Class Teacher Signature', M + 5, signY + 14, { width: colWidth - 10, align: 'left' })
    .text(`Date: ${dateText(data.dateIssued)}`, M + 5, signY + 14, { width: colWidth - 10, align: 'right' })
    .text('Principal Signature', M + colWidth + gap + 5, signY + 14, { width: colWidth - 10, align: 'left' })
    .text(`Date: ${dateText(data.dateIssued)}`, M + colWidth + gap + 5, signY + 14, { width: colWidth - 10, align: 'right' });
  doc._reportCursorY = headerY + boxHeight + 8;
}

export default function drawClassic(doc, data, options = {}) {
  const layout = options.layout || {};
  const density = options.density || layout.density || 'comfortable';
  const compact = Boolean(options.compact || density === 'compact' || density === 'condensed');
  if (options.theme) doc._reportTheme = options.theme;
  if (!doc._reportCursorY) doc._reportCursorY = M;
  if (layout.header !== false) drawHeader(doc, data, compact);
  if (layout.studentInfo !== false) drawStudentInfo(doc, data, compact);
  if (layout.subjectResults !== false) {
  let y = ensureSpace(doc, 50, { continuedTitle: 'SUBJECT RESULTS' });
  y = sectionTitle(doc, 'Subject Results', M, y, CONTENT_WIDTH, compact);
  const columns = [
    { key: 'number', label: 'No.', width: 25, align: 'center' },
    { key: 'subject', label: 'Subject', width: 145 },
    { key: 'ca1', label: 'CA1', width: 36, align: 'center' },
    { key: 'ca2', label: 'CA2', width: 36, align: 'center' },
    { key: 'ca3', label: 'CA3', width: 36, align: 'center' },
    { key: 'exam', label: 'Exam', width: 42, align: 'center' },
    { key: 'total', label: 'Total', width: 42, align: 'center' },
    { key: 'grade', label: 'Grade', width: 36, align: 'center' },
    { key: 'remark', label: 'Remark', width: 125 }
  ];
  const rows = data.subjects.map((subject, index) => ({
    number: index + 1, subject: subject.subject, ca1: subject.ca1, ca2: subject.ca2,
    ca3: subject.ca3, exam: subject.exam, total: subject.total, grade: subject.grade, remark: subject.remark
  }));
  y = table(doc, columns, rows, M, y, { width: CONTENT_WIDTH, rowHeight: compact ? 15 : 18, headerHeight: compact ? 18 : 21, compact });
  doc._reportCursorY = y + 7;
  }
  drawAttendanceAndGrades(doc, data, compact, layout);
  if (layout.subjectSummary !== false) drawPerformance(doc, data, compact);
  if (layout.classTeacherComment !== false || layout.principalComment !== false || layout.principalSignature !== false) {
    const comments = { ...data };
    if (layout.classTeacherComment === false) comments.teacherComment = '';
    if (layout.principalComment === false) comments.principalComment = '';
    if (layout.principalSignature === false) comments.principalSignature = null;
    drawComments(doc, comments, compact);
  }
  const footerY = Math.min(doc.page.height - 28, doc._reportCursorY + 4);
  doc.moveTo(M, footerY).lineTo(PAGE_WIDTH - M, footerY).lineWidth(1.2).strokeColor(colors(doc).green).stroke();
  doc.font('Helvetica-Oblique').fontSize(7).fillColor(colors(doc).muted)
    .text('Together for a Brighter Future', M, footerY + 5, { width: CONTENT_WIDTH, align: 'center' });
}
