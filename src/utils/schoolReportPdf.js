import PDFDocument from 'pdfkit';
import { GREEN, GREY, drawSchoolHeader, drawSectionTitle, drawTable, addPageNumbers, safeFileName } from './pdfCommon.js';


/**
 * The whole-school summary report (admin dashboard download).
 */
export function streamSchoolReportPdf(res, { school, year, term, data }) {
  const doc = new PDFDocument({
    size: 'A4',
    margin: 40,
    bufferPages: true,
    info: { Title: `School report ${term} ${year}`, Author: school.schoolName },
  });

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${safeFileName(`School report ${term} ${year}`)}.pdf"`);
  res.setHeader('Cache-Control', 'no-store');

  doc.pipe(res);

  const left = doc.page.margins.left;
  const printedOn = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

  let y = drawSchoolHeader(doc, school, 'SCHOOL REPORT', `${term}  |  ${year} Session  |  Generated ${printedOn}`);


  // ---------- Overview ----------
  y = drawSectionTitle(doc, '1. Overview', y);
  y = drawTable(doc, {
    y,
    columns: [
      { label: 'Active students', width: 130, align: 'center' },
      { label: 'Teachers', width: 130, align: 'center' },
      { label: 'Classes', width: 130, align: 'center' },
      { label: 'Subjects', width: 125, align: 'center' },
    ],
    rows: [[data.overview.students, data.overview.teachers, data.overview.classes, data.overview.subjects]],
  });


  // ---------- Students by level ----------
  y = drawSectionTitle(doc, '2. Students by level', y);
  y = drawTable(doc, {
    y,
    columns: [
      { label: 'Level', width: 195 },
      { label: 'Boys', width: 100, align: 'center' },
      { label: 'Girls', width: 100, align: 'center' },
      { label: 'Total', width: 120, align: 'center' },
    ],
    rows: data.byLevel.map((row) => [row.level, row.boys, row.girls, row.total]),
  });


  // ---------- Students by class ----------
  y = drawSectionTitle(doc, '3. Students by class', y);
  y = drawTable(doc, {
    y,
    columns: [
      { label: 'Class', width: 120 },
      { label: 'Class teacher', width: 195 },
      { label: 'Boys', width: 60, align: 'center' },
      { label: 'Girls', width: 60, align: 'center' },
      { label: 'Total', width: 80, align: 'center' },
    ],
    rows: data.byClass.map((row) => [row.className, row.classTeacher || '-', row.boys, row.girls, row.total]),
  });


  // ---------- Results ----------
  y = drawSectionTitle(doc, `4. Results: grade distribution (${term})`, y);

  const totalScores = data.grades.reduce((sum, row) => sum + row.count, 0);

  y = drawTable(doc, {
    y,
    columns: [
      { label: 'Grade', width: 135, align: 'center' },
      { label: 'Scores', width: 190, align: 'center' },
      { label: 'Share', width: 190, align: 'center' },
    ],
    rows: data.grades.map((row) => [
      row.grade,
      row.count,
      totalScores ? `${Math.round((row.count / totalScores) * 100)}%` : '-',
    ]),
  });

  y = drawSectionTitle(doc, '5. Results: average score by class', y);
  y = drawTable(doc, {
    y,
    columns: [
      { label: 'Class', width: 195 },
      { label: 'Students with scores', width: 160, align: 'center' },
      { label: 'Average (out of 100)', width: 160, align: 'center' },
    ],
    rows: data.classAverages.map((row) => [row.className, row.students, row.average]),
  });

  y = drawSectionTitle(doc, '6. Results: average score by subject', y);
  y = drawTable(doc, {
    y,
    columns: [
      { label: 'Subject', width: 235 },
      { label: 'Scores recorded', width: 140, align: 'center' },
      { label: 'Average', width: 140, align: 'center' },
    ],
    rows: data.subjectAverages.map((row) => [row.subjectName, row.records, row.average]),
  });


  // ---------- Attendance ----------
  y = drawSectionTitle(doc, '7. Attendance (last 30 days)', y);
  y = drawTable(doc, {
    y,
    columns: [
      { label: 'Class', width: 195 },
      { label: 'Days with records', width: 160, align: 'center' },
      { label: 'Attendance rate', width: 160, align: 'center' },
    ],
    rows: data.attendance.map((row) => [row.className, row.days, row.rate == null ? '-' : `${row.rate}%`]),
  });

  doc.font('Helvetica-Oblique').fontSize(9).fillColor(GREY)
    .text('Present and late count as attended. Excused days are left out of the rate.', left, y - 8);

  addPageNumbers(doc);
  doc.end();
}
