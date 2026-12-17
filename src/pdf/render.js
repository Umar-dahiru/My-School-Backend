import PDFDocument, { registerStdFonts } from 'pdfkit';
import Helvetica from 'pdfkit/standard-fonts/Helvetica';
import HelveticaBold from 'pdfkit/standard-fonts/HelveticaBold';
import HelveticaOblique from 'pdfkit/standard-fonts/HelveticaOblique';
import templates from './templates/index.js';

// PDFKit 0.21.0 exports registerStdFonts from its Node build. Explicitly
// register the metrics used by every report template for Wrangler's bundle.
registerStdFonts(Helvetica, HelveticaBold, HelveticaOblique);

const imageCache = new Map();
const cleanName = (value) => String(value || 'report').normalize('NFKD')
  .replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 90) || 'report';

function imageBuffer(source) {
  if (Buffer.isBuffer(source)) return source;
  if (typeof source !== 'string' || !source.startsWith('data:image/')) return null;
  if (imageCache.has(source)) return imageCache.get(source);
  const separator = source.indexOf(',');
  if (separator < 0) return null;
  try {
    const buffer = Buffer.from(source.slice(separator + 1), 'base64');
    imageCache.set(source, buffer);
    return buffer;
  } catch {
    return null;
  }
}

function scoreValue(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function gradeKey() {
  return [
    { range: '80-100', grade: 'A', label: 'Excellent' },
    { range: '70-79', grade: 'B', label: 'Very Good' },
    { range: '60-69', grade: 'C', label: 'Good' },
    { range: '50-59', grade: 'D', label: 'Credit' },
    { range: '40-49', grade: 'E', label: 'Pass' },
    { range: '0-39', grade: 'F', label: 'Fail' },
  ];
}

export function buildStudentReportData(schoolInput, reportInput, cardInput) {
  const school = schoolInput || {};
  const report = reportInput || {};
  const card = cardInput || {};
  const student = card.student || {};
  const extras = report.extras || {};
  const header = extras.header || {};
  const records = new Map(
    (Array.isArray(card.records) ? card.records : [])
      .filter(Boolean)
      .map((record) => [record.subjectId, record]),
  );
  const enrolled = Array.isArray(card.enrolledSubjects)
    ? card.enrolledSubjects.filter(Boolean)
    : (Array.isArray(report.expectedSubjects) ? report.expectedSubjects.map((item) => ({
      subjectId: item.id,
      subject: item.name,
    })) : []);

  const subjects = enrolled.map((item) => {
    const record = records.get(item.subjectId);
    return {
      subject: item.subject || record?.subject || '—',
      ca1: scoreValue(record?.ca1),
      ca2: scoreValue(record?.ca2),
      ca3: scoreValue(record?.ca3),
      exam: scoreValue(record?.exam),
      total: scoreValue(record?.total),
      grade: record?.grade || null,
      remark: record?.remark || null,
    };
  });

  const withResults = subjects.filter((subject) => subject.total !== null);
  const passed = withResults.filter((subject) => subject.total >= 40).length;
  const failed = withResults.filter((subject) => subject.total < 40).length;
  const complete = subjects.length > 0 && withResults.length === subjects.length;
  const total = complete ? withResults.reduce((sum, subject) => sum + subject.total, 0) : null;
  const average = complete ? total / subjects.length : null;
  const attendance = card.attendance || {};
  const attendancePercent = attendance.percent ?? attendance.percentage ?? null;
  const position = !complete
    ? 'Pending'
    : (card.position
      ? String(card.position) + ' of ' + String(card.totalStudents ?? card.of ?? report.students?.length ?? 0)
      : 'Not ranked');
  const promotion = report.term !== 'Third Term'
    ? 'After Third Term'
    : (card.promotionDecision || card.promotionRecommendation || 'Pending');

  return {
    school: {
      name: school.schoolName || school.shortName || 'School',
      address: school.address || '',
      logoBuffer: header.showLogo === false ? null : imageBuffer(school.logo || null),
    },
    reportTitle: header.title || 'STUDENT REPORT CARD',
    term: report.term || '',
    session: report.year || '',
    student: {
      name: student.name || '—',
      admissionNo: student.admissionNo || '—',
      gender: student.gender || '—',
      className: report.class?.name || '—',
      level: report.class?.level || '—',
    },
    classPosition: position,
    promotion,
    classSize: card.totalStudents ?? card.of ?? report.students?.length ?? 0,
    subjects,
    attendance: {
      opened: attendance.opened ?? attendance.daysOpened ?? null,
      present: attendance.present ?? attendance.daysPresent ?? null,
      late: attendance.late ?? null,
      absent: attendance.absent ?? null,
      percent: attendancePercent,
      status: attendance.status || (attendancePercent == null
        ? 'Not available'
        : (Number(attendancePercent) >= 75 ? 'Satisfactory' : 'Needs review')),
    },
    summary: {
      totalSubjects: subjects.length,
      withResults: withResults.length,
      passed,
      failed,
      overallTotal: complete ? total : 'Pending',
      average: complete ? average.toFixed(1) : 'Pending',
      grade: complete ? (card.grade || '—') : 'Pending',
      position,
      hasIncompleteResults: withResults.length < subjects.length,
    },
    gradeKey: gradeKey(),
    teacherComment: card.teacherComment || card.classTeacherComment || '',
    headTeacherComment: card.headTeacherComment || '',
    principalComment: card.principalComment || '',
    teacherSignatureBuffer: imageBuffer(card.headTeacherSignature || card.classTeacherSignature || card.teacherSignature || null),
    principalSignatureBuffer: imageBuffer(extras.signature?.image || null),
    dateIssued: new Date().toISOString(),
  };
}

function drawErrorPage(doc, studentName) {
  const name = String(studentName || 'this student');
  doc.save().font('Helvetica-Bold').fontSize(16).fillColor('#172033')
    .text('Report card could not be generated', 30, 60, { width: doc.page.width - 60 });
  doc.font('Helvetica').fontSize(11).fillColor('#647082')
    .text('Error generating report for ' + name + '. Please retry this student or contact support.',
      30, 92, { width: doc.page.width - 60, lineGap: 3 });
  doc.restore();
}

export function streamTemplateReportPdf(res, {
  school,
  report,
  cards,
  template = 'classic',
  fileName,
}) {
  const draw = templates[template];
  if (!draw) throw new Error('Unknown report-card template.');
  if (!Array.isArray(cards) || cards.length === 0) throw new Error('No student report data is available.');

  // Normalize and validate every card before setting headers or piping. Errors
  // in one student's database record therefore cannot fail the whole response.
  const sharedSchool = { ...(school || {}) };
  const data = cards.map((card) => buildStudentReportData(sharedSchool, report, card));
  if (!data.length) throw new Error('No student report data is available.');

  const safeName = cleanName(fileName);
  const startedAt = Date.now();
  let bytesWritten = 0;
  const doc = new PDFDocument({
    size: 'A4',
    margin: 30,
    autoFirstPage: false,
    bufferPages: false,
    compress: true,
  });

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'inline; filename="' + safeName + '.pdf"');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Report-Card-Count', String(data.length));

  doc.on('data', (chunk) => { bytesWritten += chunk.length; });
  doc.on('end', () => {
    console.info(JSON.stringify({
      event: 'report_pdf_complete',
      template,
      studentCount: data.length,
      durationMs: Date.now() - startedAt,
      bytes: bytesWritten,
    }));
  });
  doc.on('error', (error) => {
    console.error(JSON.stringify({
      event: 'report_pdf_stream_error',
      template,
      studentCount: data.length,
      durationMs: Date.now() - startedAt,
      message: String(error?.message || 'PDF stream error').slice(0, 240),
    }));
    if (!res.headersSent && !res.writableEnded) {
      res.status(500).json({ error: 'Unable to generate the report-card PDF.' });
    } else if (!res.destroyed) {
      res.destroy(error);
    }
  });
  res.on('close', () => {
    if (!res.writableFinished && !doc.destroyed) {
      doc.destroy(new Error('Client disconnected during report PDF generation.'));
    }
  });

  // Start streaming only after all request data has been normalized.
  doc.pipe(res);
  const layout = report?.extras?.layout || {};
  const density = layout.density || 'comfortable';

  data.forEach((card, index) => {
    const sourceCard = cards[index] || {};
    try {
      doc.addPage({ size: 'A4', margin: 30 });
      doc._reportCursorY = 30;
      draw(doc, card, { layout, density });
    } catch (error) {
      console.error(JSON.stringify({
        event: 'report_pdf_student_error',
        studentId: sourceCard.student?.id || null,
        studentName: sourceCard.student?.name || 'Unknown student',
        template,
        message: String(error?.message || 'Student PDF rendering failed').slice(0, 240),
      }));
      try {
        doc.addPage({ size: 'A4', margin: 30 });
        drawErrorPage(doc, sourceCard.student?.name);
      } catch (pageError) {
        doc.destroy(pageError);
      }
    }
  });

  doc.end();
  return doc;
}
