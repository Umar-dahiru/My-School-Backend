import PDFDocument from 'pdfkit';
import { GREEN, GREY, LINE, drawSchoolHeader, addPageNumbers, safeFileName } from './pdfCommon.js';


/**
 * Stream an exam paper as a PDF: header, details, instructions, then
 * Section A (objective) and Section B (theory). The answer key is added
 * on its own page only when withAnswers is true.
 */
export function streamExamPdf(res, { school, paper, questions, withAnswers }) {
  const fileName = safeFileName(`${paper.className} ${paper.subjectName} ${paper.term} ${paper.year} exam`);

  const doc = new PDFDocument({
    size: 'A4',
    margin: 50,
    bufferPages: true,
    info: { Title: `${paper.title} - ${paper.subjectName}`, Author: school.schoolName },
  });

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${fileName}.pdf"`);
  res.setHeader('Cache-Control', 'no-store');

  doc.pipe(res);

  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;
  const bottomLimit = () => doc.page.height - doc.page.margins.bottom - 90;

  const objective = questions.filter((q) => q.section === 'objective');
  const theory = questions.filter((q) => q.section === 'theory');
  const totalMarks = questions.reduce((sum, q) => sum + q.marks, 0);


  // ---------- Heading and details ----------
  let y = drawSchoolHeader(doc, school, paper.title.toUpperCase(), `${paper.term}  |  ${paper.year} Session`);

  const details = [
    ['Subject', paper.subjectName],
    ['Class', paper.className],
    ['Duration', paper.durationMinutes ? `${paper.durationMinutes} minutes` : '-'],
    ['Total marks', String(totalMarks)],
  ];

  doc.roundedRect(left, y, width, 58, 4).lineWidth(0.8).strokeColor(LINE).stroke();

  details.forEach(([label, value], index) => {
    const x = left + 12 + (index % 2) * (width / 2);
    const rowY = y + 12 + Math.floor(index / 2) * 22;

    doc.font('Helvetica-Bold').fontSize(9).fillColor(GREY).text(`${label}:`, x, rowY, { width: 80, lineBreak: false });
    doc.font('Helvetica').fontSize(10).fillColor('#000000')
      .text(value, x + 78, rowY - 1, { width: width / 2 - 96, lineBreak: false, ellipsis: true });
  });

  y += 74;

  if (paper.instructions) {
    doc.font('Helvetica-Bold').fontSize(10).fillColor('#000000').text('Instructions:', left, y);
    doc.font('Helvetica').fontSize(10).fillColor('#222222').text(paper.instructions, left, doc.y + 2, { width });
    y = doc.y + 12;
  }

  doc.x = left;
  doc.y = y;


  // ---------- One section of questions ----------
  function writeSection(letter, name, list) {
    if (list.length === 0) return;

    if (doc.y > bottomLimit()) doc.addPage();

    const marks = list.reduce((sum, q) => sum + q.marks, 0);

    doc.moveDown(0.4);
    doc.font('Helvetica-Bold').fontSize(12).fillColor(GREEN)
      .text(`SECTION ${letter}: ${name.toUpperCase()}  (${marks} marks)`, left, doc.y, { width });
    doc.moveDown(0.6);

    list.forEach((question, index) => {
      // Keep a question and its options together on one page.
      if (doc.y > bottomLimit()) doc.addPage();

      doc.font('Helvetica-Bold').fontSize(11).fillColor('#000000')
        .text(`${index + 1}. `, left, doc.y, { continued: true, width })
        .font('Helvetica')
        .text(question.body, { continued: true })
        .font('Helvetica-Oblique').fillColor(GREY)
        .text(`   [${question.marks} mark${question.marks === 1 ? '' : 's'}]`);

      if (question.section === 'objective') {
        [['A', question.optionA], ['B', question.optionB], ['C', question.optionC], ['D', question.optionD]]
          .filter(([, text]) => text)
          .forEach(([letterOption, text]) => {
            doc.font('Helvetica').fontSize(10.5).fillColor('#000000')
              .text(`${letterOption}.  ${text}`, left + 22, doc.y + 2, { width: width - 22 });
          });
      }

      doc.moveDown(0.9);
    });
  }

  writeSection('A', 'Objective questions', objective);
  writeSection(objective.length ? 'B' : 'A', 'Theory questions', theory);

  doc.font('Helvetica-Oblique').fontSize(10).fillColor(GREY)
    .text(`Teacher: ${paper.teacherName}`, left, doc.y + 10, { width, align: 'right' });


  // ---------- Answer key (optional) ----------
  if (withAnswers && objective.length > 0) {
    doc.addPage();
    doc.font('Helvetica-Bold').fontSize(13).fillColor(GREEN)
      .text('ANSWER KEY (objective questions)', left, doc.page.margins.top, { width });
    doc.moveDown(0.6);

    const line = objective
      .map((question, index) => `${index + 1}. ${question.answer || '-'}`)
      .join('      ');

    doc.font('Helvetica').fontSize(11).fillColor('#000000').text(line, left, doc.y, { width, lineGap: 6 });
  }

  addPageNumbers(doc);
  doc.end();
}
