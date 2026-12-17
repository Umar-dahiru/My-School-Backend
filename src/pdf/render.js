import PDFDocument, { registerStdFonts } from 'pdfkit';
import Helvetica from 'pdfkit/standard-fonts/Helvetica';
import HelveticaBold from 'pdfkit/standard-fonts/HelveticaBold';
import HelveticaOblique from 'pdfkit/standard-fonts/HelveticaOblique';

// Wrangler bundles the Worker into one module, so register the standard
// font metrics explicitly instead of relying on package-relative files.
registerStdFonts(Helvetica, HelveticaBold, HelveticaOblique);
import templates from './templates/index.js';

const cleanName = value => String(value || 'report').normalize('NFKD')
  .replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 90) || 'report';

function gradeKey(config) {
  const grades = config?.grades || [];
  return grades.map((grade, index) => ({
    range: `${grade.min}-${index === 0 ? 100 : Number(grades[index - 1].min) - 1}`,
    grade: grade.grade,
    label: grade.remark
  }));
}

export function buildStudentReportData(school, report, card) {
  const records = new Map((card.records || []).map(record => [record.subjectId, record]));
  const enrolled = Array.isArray(card.enrolledSubjects) ? card.enrolledSubjects : [];
  const subjects = enrolled.map(item => {
    const record = records.get(item.subjectId);
    return {
      subject: item.subject,
      ca1: record?.ca1 ?? null, ca2: record?.ca2 ?? null, ca3: record?.ca3 ?? null,
      exam: record?.exam ?? null, total: record?.total ?? null,
      grade: record?.grade ?? null, remark: record?.remark ?? null
    };
  });
  const complete = subjects.length > 0 && subjects.every(subject => subject.total !== null && subject.total !== undefined);
  const passMark = 40;
  const validScores = subjects.filter(subject => subject.total !== null && subject.total !== undefined);
  const passed = validScores.filter(subject => Number(subject.total) >= passMark).length;
  const failed = validScores.filter(subject => Number(subject.total) < passMark).length;
  const total = complete ? validScores.reduce((sum, subject) => sum + Number(subject.total), 0) : null;
  const average = complete ? total / subjects.length : null;
  const attendance = card.attendance || {};
  const overallGrade = complete ? (card.grade || '—') : 'Pending — incomplete results';
  const position = !complete ? 'Pending — incomplete results' : card.position ? `${card.position} of ${card.totalStudents ?? card.of ?? report.students.length}` : 'Not ranked';
  const promotion = report.term !== 'Third Term' ? 'Available after Third Term' : (card.promotionDecision || card.promotionRecommendation || 'Pending');
  return {
    school: { name: school.schoolName || school.shortName || 'School', address: school.address || '', logoPath: school.logo || null },
    term: report.term, session: report.year,
    student: {
      name: card.student?.name || '—', admissionNo: card.student?.admissionNo || '—',
      gender: card.student?.gender || '—', className: report.class?.name || '—', level: report.class?.level || '—'
    },
    classPosition: position, promotion, classSize: card.totalStudents ?? card.of ?? report.students.length,
    subjects,
    attendance: {
      opened: attendance.opened ?? attendance.daysOpened ?? null,
      present: attendance.present ?? attendance.daysPresent ?? null,
      late: attendance.late ?? null, absent: attendance.absent ?? null,
      percent: attendance.percent ?? attendance.percentage ?? null,
      status: attendance.status || (attendance.percent == null ? 'Not available' : Number(attendance.percent) >= 75 ? 'Satisfactory' : 'Needs review')
    },
    summary: {
      totalSubjects: subjects.length, passed, failed,
      overallTotal: complete ? total : 'Pending — incomplete results',
      average: complete ? average.toFixed(1) : 'Pending — incomplete results',
      grade: overallGrade, position
    },
    gradeKey: gradeKey(report.gradingConfig),
    teacherComment: card.teacherComment || card.classTeacherComment || card.development?.teacherComment || 'No comment provided.',
    principalComment: card.principalComment || 'No comment provided.',
    teacherSignature: card.classTeacherSignature || null,
    principalSignature: report.extras?.signature?.image || null,
    dateIssued: new Date().toISOString()
  };
}

export function streamTemplateReportPdf(res, { school, report, cards, template = 'classic', fileName }) {
  const draw = templates[template];
  if (!draw) throw new Error('Unknown report-card template.');
  const data = cards.map(card => buildStudentReportData(school, report, card));
  if (!data.length) throw new Error('No student report data is available.');
  const safeName = cleanName(fileName);
  const doc = new PDFDocument({ size: 'A4', margin: 36, autoFirstPage: true, bufferPages: false, compress: true });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${safeName}.pdf"`);
  res.setHeader('Cache-Control', 'private, no-store');
  doc.on('error', error => { if (!res.headersSent) res.status(500).end(); else res.destroy(error); });
  doc.pipe(res);
  data.forEach((card, index) => {
    if (index > 0) {
      doc.addPage({ size: 'A4', margin: 36 });
      doc._reportCursorY = 36;
    }
    draw(doc, card, { layout: report.extras?.layout || {}, density: report.extras?.layout?.density || 'comfortable' });
  });
  doc.end();
  return doc;
}
