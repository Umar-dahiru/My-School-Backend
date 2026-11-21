import PDFDocument from 'pdfkit';
import { gradeKeyForConfig } from './gradingConfig.js';

// Clean, borderless A4 report card. Section visibility is controlled per level
// by report_level_layouts and passed in through report.extras.layout.
const GREEN = '#4D927B';
const DARK = '#356F5C';
const PALE = '#EAF3ED';
const PALE2 = '#F8FBF9';
const LINE = '#9DB8A8';
const TEXT = '#263F35';
const MUTED = '#5D7468';
const WHITE = '#ffffff';
const PAGE = { top: 24, bottom: 24, left: 24, right: 24 };
const GAP = 8;
const FALLBACK_HEADER = { title: 'STUDENT REPORT CARD', motto: '', phone: '', email: '', showLogo: true };


function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd']; const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
}
function formatPosition(card) {
  if (card.position) {
    const classSize = card.totalStudents ?? card.of;
    return classSize ? `${ordinal(card.position)} out of ${classSize} students` : ordinal(card.position);
  }
  return card.rankingStatus === 'Pending' ? 'Pending — incomplete results' : 'Not ranked';
}
function formatSummaryPosition(card) {
  if (card.position) {
    const classSize = card.totalStudents ?? card.of;
    return classSize ? `${ordinal(card.position)} of ${classSize}` : ordinal(card.position);
  }
  return card.rankingStatus === 'Pending' ? 'Pending — incomplete results' : 'Not ranked';
}
function longDate(value) {
  if (!value) return '-';
  return new Date(`${value}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}
function money(amount) {
  return `NGN ${Number(amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
function txt(doc, value, x, y, w, h, opts = {}) {
  const {
    size = 8.5, bold = false, color = TEXT, align = 'left',
    valign = 'center', pad = 5, italic = false,
    fit = false, minSize = 6, nowrap = false,
  } = opts;
  const font = italic ? 'Helvetica-Oblique' : bold ? 'Helvetica-Bold' : 'Helvetica';
  const text = String(value ?? '-');
  const availableWidth = Math.max(1, w - pad * 2);
  let actualSize = size;

  doc.font(font).fontSize(actualSize);
  if (fit) {
    while (actualSize > minSize && doc.widthOfString(text) > availableWidth) {
      actualSize = Math.max(minSize, actualSize - 0.5);
      doc.fontSize(actualSize);
    }
  }

  const th = nowrap
    ? actualSize * 1.2
    : doc.heightOfString(text, { width: availableWidth, align, lineGap: 0 });
  const ty = valign === 'top' ? y + pad : y + Math.max(2, (h - th) / 2);
  doc.fillColor(color).text(text, x + pad, ty, {
    width: availableWidth, align, lineGap: 0, ellipsis: true, lineBreak: !nowrap,
  });
}
function panelTitle(doc, title, x, y, w, h = 19) {
  doc.save().fillColor(GREEN).roundedRect(x, y, w, h, 4).fill().restore();
  txt(doc, title.toUpperCase(), x, y, w, h, { size: 7.6, bold: true, color: WHITE, align: 'left', pad: 7 });
}
function softRow(doc, x, y, w, h, label, value, labelW = w * .48, opts = {}) {
  doc.save().fillColor(opts.fill || PALE2).rect(x, y, w, h).fill().restore();
  doc.rect(x, y, w, h).lineWidth(.5).strokeColor(LINE).stroke();
  doc.moveTo(x + labelW, y).lineTo(x + labelW, y + h).lineWidth(.5).strokeColor(LINE).stroke();
  txt(doc, label, x, y, labelW, h, { size: opts.size || 8.3, color: MUTED, pad: 6 });
  txt(doc, value, x + labelW, y, w - labelW, h, { size: opts.size || 8.3, bold: opts.bold !== false, pad: 6, align: opts.align || 'left' });
}
// Keep the one-page layout when content fits. If enabled sections exceed the
// printable area, move complete sections/rows to a continuation page instead
// of shrinking the entire report to an unreadable size.
function ensure(doc, state, height) {
  const bottom = doc.page.height - PAGE.bottom;
  if (state.y + height <= bottom) return;
  doc.addPage();
  state.y = PAGE.top;
  doc.save().font('Helvetica-Bold').fontSize(8).fillColor(MUTED)
    .text('STUDENT REPORT CARD — CONTINUED', PAGE.left, 9, { width: doc.page.width - PAGE.left - PAGE.right, align: 'right' })
    .restore();
}

function estimateCardHeight({ school, report, card, layout, header, period, fee }) {
  let height = 20; // footer and breathing room

  if (layout.header) {
    const contacts = [header.phone ? `Tel: ${header.phone}` : '', header.email ? `Email: ${header.email}` : ''].filter(Boolean).join('   |   ');
    const headerTextHeight = 25 + (header.motto ? 15 : 0) + (school.address ? 22 : 0) + (contacts ? 15 : 0);
    const logoHeight = header.showLogo && school.logo ? 68 : 0;
    height += Math.max(headerTextHeight, logoHeight) + 5 + 47;
  }

  if (layout.studentInfo) height += 22 * 2 + 8;

  if (layout.subjectResults) {
    const count = (card.records || []).length;
    height += 20 + 24 + 16 + (count ? count * 20 : 27) + 8;
  }

  let maxPanelRows = 0;
  if (layout.subjectSummary) maxPanelRows = Math.max(maxPanelRows, 7);
  if (layout.attendanceSummary) maxPanelRows = Math.max(maxPanelRows, 6);
  if (layout.gradeKey) maxPanelRows = Math.max(maxPanelRows, (report.gradingConfig?.grades || []).length || 6);
  if (maxPanelRows) {
    const rowH = Math.max(13, Math.min(18, 83 / maxPanelRows));
    height += 20 + maxPanelRows * rowH + 8;
  }

  if (layout.customFields?.some((field) => field.visible && field.label)) height += 19 + Math.ceil(layout.customFields.filter((field) => field.visible && field.label).length / 2) * 19 + 8;

  if (layout.schoolSummary) {
    let notices = 0;
    if (period.schoolCloses) notices += 1;
    if (period.nextTermBegins) notices += 1;
    if (fee.amount != null || fee.note) notices += 1;
    if (period.notice) notices += 1;
    if (notices) height += 19 + notices * 19 + 8;
  }

  const commentCount = Number(Boolean(layout.classTeacherComment))
    + Number(Boolean(layout.headTeacherComment))
    + Number(Boolean(layout.formMasterComment))
    + Number(Boolean(layout.formMistressComment))
    + Number(Boolean(layout.principalComment));
  if (commentCount) height += Math.ceil(commentCount / 3) * 96;
  else if (layout.principalSignature) height += 62;

  if (report.pendingSubjects?.length) height += 18;
  return height + 8;
}
function drawCard(doc, school, report, card) {
  const state = { y: PAGE.top };
  const y = () => state.y;
  const setY = (v) => { state.y = v; };
  const left = PAGE.left;
  const width = doc.page.width - PAGE.left - PAGE.right;
  const extras = report.extras || {};
  const header = extras.header || FALLBACK_HEADER;
  const period = extras.period || {};
  const fee = extras.fee || {};
  const signature = extras.signature || { name: school.principal || 'The Principal', image: '' };
  const gradingConfig = report.gradingConfig || {
    caCount: 3, caMarks: [10, 10, 10], examMarks: 70,
    grades: [
      { min: 80, grade: 'A', remark: 'Excellent' }, { min: 70, grade: 'B', remark: 'Very Good' },
      { min: 60, grade: 'C', remark: 'Good' }, { min: 50, grade: 'D', remark: 'Credit' },
      { min: 40, grade: 'E', remark: 'Pass' }, { min: 0, grade: 'F', remark: 'Fail' },
    ],
  };
  const passMark = gradingConfig.grades.find((grade) => grade.grade === 'E')?.min ?? 40;
  const layout = {
    header: true, studentInfo: true, subjectResults: true, subjectSummary: true,
    attendanceSummary: true, gradeKey: true, schoolSummary: true,
    classTeacherComment: true, headTeacherComment: false, formMasterComment: false, formMistressComment: false,
    principalComment: true, principalSignature: true,
    affectiveAssessment: false, psychomotorAssessment: false, developmentComment: false,
    ...(extras.layout || {}),
  };

  // School identity header: no outer page frame.
  if (layout.header) {
    let logoOk = false;
    if (header.showLogo && school.logo) {
      try { const b = Buffer.from(school.logo.split(',')[1], 'base64'); doc.image(b, left, y(), { fit: [66, 66] }); logoOk = true; } catch { /* optional logo */ }
    }
    const x = left + (logoOk ? 72 : 0);
    const w = width - (logoOk ? 72 : 0);
    const top = y();
    txt(doc, String(school.schoolName || '').toUpperCase(), x, top, w, 25, {
      size: 15, minSize: 8, fit: true, nowrap: true, bold: true, color: DARK, align: 'center', pad: 2,
    });
    let yy = top + 25;
    if (header.motto) { txt(doc, header.motto, x, yy, w, 15, { size: 9, italic: true, color: GREEN, align: 'center' }); yy += 15; }
    if (school.address) { txt(doc, school.address, x, yy, w, 22, { size: 8.3, color: MUTED, align: 'center' }); yy += 22; }
    const contacts = [header.phone ? `Tel: ${header.phone}` : '', header.email ? `Email: ${header.email}` : ''].filter(Boolean).join('   |   ');
    if (contacts) { txt(doc, contacts, x, yy, w, 15, { size: 8, color: MUTED, align: 'center' }); yy += 15; }
    setY(Math.max(yy, top + (logoOk ? 68 : 0)) + 5);
    doc.save().fillColor(GREEN).roundedRect(left, y(), width, 39, 6).fill().restore();
    txt(doc, String(header.title || FALLBACK_HEADER.title).toUpperCase(), left + 5, y() + 2, width - 10, 21, { size: 13, bold: true, color: WHITE, align: 'center' });
    txt(doc, `${report.term}   |   ${report.year} Session`, left + 5, y() + 21, width - 10, 15, { size: 9.5, bold: true, color: WHITE, align: 'center' });
    setY(y() + 47);
  }

  // Student particulars in a lightly shaded, open grid.
  if (layout.studentInfo) {
    const student = card.student || {};
    const positionText = formatPosition(card);
    const recommendationLabels = {
      promote: 'Recommend promotion',
      review: 'Needs review',
      repeat: 'Recommend repeat',
      no_data: 'Insufficient results',
    };
    const fields = [
      ['Student Name', student.name], ['Admission No.', student.admissionNo],
      ['Gender', student.gender], ['Class / Section', report.class?.name],
      ['Education Level', report.class?.level], ['Class Position', positionText],
      ['Promotion Recommendation', recommendationLabels[card.promotionRecommendation] || card.promotionRecommendation || 'Not available'],
      ['Total Students in Class', card.totalStudents ?? card.of ?? 0],
    ];
    const cols = 4; const cw = width / cols; const rh = 22;
    ensure(doc, state, rh * 2 + 7);
    fields.forEach(([label, value], i) => {
      const row = Math.floor(i / cols); const col = i % cols; const xx = left + col * cw; const yy = y() + row * rh;
      if ((row + col) % 2 === 0) { doc.save().fillColor(PALE2).rect(xx, yy, cw, rh).fill().restore(); }
      doc.rect(xx, yy, cw, rh).lineWidth(.45).strokeColor(LINE).stroke();
      txt(doc, `${label}:`, xx, yy + 1, cw, 10, { size: 6.4, color: MUTED, pad: 4 });
      txt(doc, value || '-', xx, yy + 10, cw, 16, { size: 7.4, bold: true, color: DARK, pad: 4 });
      if (col > 0) doc.moveTo(xx, yy + 3).lineTo(xx, yy + rh - 3).lineWidth(.4).strokeColor(LINE).stroke();
    });
    setY(y() + rh * 2 + 8);
  }

  // Subject results table. The layout remains legible on A4 and keeps all existing score fields.
  if (layout.subjectResults) {
    const cols = [
      ['No.', 24, 'center'], ['Subject', 149, 'left'], ['CA1', 32, 'center'], ['CA2', 32, 'center'],
      ['CA3', 32, 'center'], ['Exam', 36, 'center'], ['Total', 36, 'center'], ['Grade', 34, 'center'], ['Remark', 106, 'left'],
    ];
    const scale = width / cols.reduce((s, c) => s + c[1], 0);
    const widths = cols.map(c => c[1] * scale);
    const rowH = 20;
    const drawHead = () => {
      let xx = left;
      cols.forEach(([label,,align], i) => {
        doc.save().fillColor(GREEN).rect(xx, y(), widths[i], 24).fill().restore();
        doc.rect(xx, y(), widths[i], 24).lineWidth(.55).strokeColor(LINE).stroke();
        txt(doc, label, xx, y(), widths[i], 24, { size: 7.6, bold: true, color: WHITE, align, pad: 2 });
        xx += widths[i];
      });
      setY(y() + 24);
    };
    ensure(doc, state, 45);
    panelTitle(doc, 'Subject Results', left, y(), width, 20);
    setY(y() + 20);
    drawHead();
    const records = card.records || [];
    if (!records.length) { txt(doc, 'No assessment records for this term yet.', left, y(), width, 27, { size: 9, italic: true, color: MUTED, align: 'center' }); setY(y() + 27); }
    records.forEach((r, index) => {
      const previousY = y();
      ensure(doc, state, rowH + 44);
      if (y() !== previousY) {
        panelTitle(doc, 'Subject Results (continued)', left, y(), width, 20);
        setY(y() + 20);
        drawHead();
      }
      const values = [
        index + 1, r.subject,
        gradingConfig.caCount >= 1 ? r.ca1 : '—',
        gradingConfig.caCount >= 2 ? r.ca2 : '—',
        gradingConfig.caCount >= 3 ? r.ca3 : '—',
        r.exam, r.total, r.grade, r.remark,
      ];
      let xx = left;
      values.forEach((v, i) => {
        if (index % 2 === 0) { doc.save().fillColor(PALE2).rect(xx, y(), widths[i], rowH).fill().restore(); }
        doc.rect(xx, y(), widths[i], rowH).lineWidth(.5).strokeColor(LINE).stroke();
        txt(doc, v ?? '-', xx, y(), widths[i], rowH, { size: i === 8 ? 7.0 : 7.5, bold: i === 7 || i === 8, align: cols[i][2], pad: 2 });
        xx += widths[i];
      });
      setY(y() + rowH);
    });
    setY(y() + 8);
  }

  // Configurable affective and psychomotor assessments use the exact rating
  // labels saved with each student's submitted assessment.
  const development = card.development || null;
  const developmentSnapshot = development?.settingsSnapshot || extras.developmentSettings?.settings || {};
  const developmentScale = developmentSnapshot.ratingScale || [];
  const developmentRatings = development?.ratings || {};
  const drawDevelopmentGroup = (enabled, title, traits, groupKey, compact = false) => {
    if (!enabled || !traits?.length) return;
    const rows = traits.map((trait) => {
      const score = developmentRatings[groupKey]?.[trait.id];
      const label = score == null ? 'Not assessed' : developmentScale.find((item) => Number(item.score) === Number(score))?.label || String(score);
      return [trait.label, label];
    });
    const headingHeight = 20;
    const rowHeight = compact ? 13 : 17;
    const tableWidth = compact ? width * 0.76 : width;
    const tableLeft = left + (width - tableWidth) / 2;
    const labelWidth = tableWidth * (compact ? 0.72 : 0.68);
    ensure(doc, state, headingHeight + rowHeight + 8);
    panelTitle(doc, title, tableLeft, y(), tableWidth, headingHeight);
    setY(y() + headingHeight);
    const drawCell = (x, yy, w, h, value, align = 'left', bold = false) => {
      doc.save().fillColor(PALE2).rect(x, yy, w, h).fill().restore();
      doc.rect(x, yy, w, h).lineWidth(.5).strokeColor(LINE).stroke();
      txt(doc, value, x, yy, w, h, { size: compact ? 6.7 : 7.4, align, bold, pad: compact ? 3 : 4 });
    };
    drawCell(tableLeft, y(), labelWidth, rowHeight, 'Assessment trait', 'left', true);
    drawCell(tableLeft + labelWidth, y(), tableWidth - labelWidth, rowHeight, 'Rating', 'center', true);
    setY(y() + rowHeight);
    rows.forEach(([trait, rating]) => {
      const previousY = y();
      ensure(doc, state, rowHeight + 42);
      if (y() !== previousY) {
        panelTitle(doc, `${title} (continued)`, tableLeft, y(), tableWidth, headingHeight);
        setY(y() + headingHeight);
        drawCell(tableLeft, y(), labelWidth, rowHeight, 'Assessment trait', 'left', true);
        drawCell(tableLeft + labelWidth, y(), tableWidth - labelWidth, rowHeight, 'Rating', 'center', true);
        setY(y() + rowHeight);
      }
      drawCell(tableLeft, y(), labelWidth, rowHeight, trait);
      drawCell(tableLeft + labelWidth, y(), tableWidth - labelWidth, rowHeight, rating, 'center', true);
      setY(y() + rowHeight);
    });
    setY(y() + 7);
  };
  drawDevelopmentGroup(layout.affectiveAssessment, 'Affective / Behavioural Development', developmentSnapshot.affectiveTraits, 'affective');
  drawDevelopmentGroup(layout.psychomotorAssessment, 'Psychomotor / Practical Skills', developmentSnapshot.psychomotorTraits, 'psychomotor', true);
  if (layout.developmentComment && development?.teacherComment) {
    ensure(doc, state, 42);
    panelTitle(doc, 'Teacher Development Comment', left, y(), width, 19);
    txt(doc, development.teacherComment, left, y() + 19, width, 35, { size: 7.4, valign: 'top', pad: 5 });
    setY(y() + 56);
  }

  // Summary panels adapt to the selected sections; no blank columns are left behind.
  const panels = [];
  if (layout.subjectSummary) panels.push({ title: 'Subject Performance Summary', rows: [
    ['Total subjects', card.subjectsCount], ['Subjects passed', (card.records || []).filter(r => r.total != null && Number(r.total) >= passMark).length],
    ['Subjects failed', (card.records || []).filter(r => r.total != null && Number(r.total) < passMark).length], ['Overall total', card.total == null ? 'Pending — incomplete results' : `${card.total} / ${Number(card.subjectsCount || 0) * 100}`],
    ['Average', card.average == null ? '-' : Number(card.average).toFixed(1)], ['Grade', card.grade || '-'],
    ['Position in class', formatSummaryPosition(card)],
  ] });
  if (layout.attendanceSummary) {
    const a = card.attendance;
    panels.push({ title: 'Attendance Summary', rows: [
      ['Days school opened', a ? a.opened : '-'], ['Days present', a ? a.present : '-'], ['Days late', a ? a.late : '-'],
      ['Days absent', a ? a.absent : '-'], ['Attendance (%)', a?.percent == null ? '-' : `${a.percent}%`], ['Status', a?.percent == null ? 'Not available' : a.percent >= 75 ? 'Satisfactory' : 'Needs review'],
    ] });
  }
  if (layout.gradeKey) panels.push({
    title: 'Key to Grades',
    rows: gradeKeyForConfig(gradingConfig).map(g => [`${g.range}`, `${g.grade} — ${g.remark}`]),
  });
  if (panels.length) {
    const gap = 6; const panelW = (width - gap * (panels.length - 1)) / panels.length;
    const maxRows = Math.max(...panels.map(p => p.rows.length)); const headH = 20; const rowH = Math.max(13, Math.min(18, 83 / maxRows));
    ensure(doc, state, headH + maxRows * rowH + 8);
    panels.forEach((p, pi) => {
      const px = left + pi * (panelW + gap);
      panelTitle(doc, p.title, px, y(), panelW, headH);
      p.rows.forEach(([label, value], ri) => softRow(doc, px, y() + headH + ri * rowH, panelW, rowH, label, value, panelW * (pi === 0 ? .62 : .48), { size: 7.0 }));
    });
    setY(y() + headH + maxRows * rowH + 8);
  }

  if (layout.customFields?.some((field) => field.visible && field.label)) {
    const fields = layout.customFields.filter((field) => field.visible && field.label);
    ensure(doc, state, 19 + Math.ceil(fields.length / 2) * 19 + 8);
    panelTitle(doc, 'Additional School Information', left, y(), width, 19);
    setY(y() + 19);
    const cellW = width / Math.min(fields.length, 2);
    fields.forEach((field, index) => {
      const row = Math.floor(index / 2);
      const col = index % 2;
      softRow(doc, left + col * cellW, y() + row * 19, cellW, 19, field.label, field.value || '-', cellW * .48, { size: 7 });
    });
    setY(y() + Math.ceil(fields.length / 2) * 19 + 8);
  }

  if (layout.schoolSummary) {
    const notices = [];
    if (period.schoolCloses) notices.push(['School closes on', longDate(period.schoolCloses)]);
    if (period.nextTermBegins) notices.push(['School resumes on', longDate(period.nextTermBegins)]);
    if (fee.amount != null || fee.note) notices.push([`Next Term School Fees (${report.class?.level || ''})`, [fee.amount != null ? money(fee.amount) : '', fee.note].filter(Boolean).join(' — ')]);
    if (period.notice) notices.push(['Notice to parents', period.notice]);
    if (notices.length) {
      ensure(doc, state, 20 + notices.length * 19 + 8);
      panelTitle(doc, 'School Summary', left, y(), width, 19); setY(y() + 19);
      notices.forEach(([a,b]) => { softRow(doc, left, y(), width, 19, a, b, 160, { size: 7 }); setY(y() + 19); });
      setY(y() + 8);
    }
  }

  // Class Teacher / Head Teacher / Principal panels. Only enabled sections are
  // included; the remaining panels automatically expand to use the available width.
  const comments = [];
  const classTeacherComment = card.teacherComment || card.development?.teacherComment || '';
  const classTeacherName = card.classTeacherName || '';
  const classTeacherSignature = card.classTeacherSignature || '';
  if (layout.classTeacherComment) comments.push({
    title: "Class Teacher's Comment",
    body: classTeacherComment,
    name: classTeacherName,
    signature: classTeacherSignature,
    role: 'Class Teacher',
  });
  if (layout.headTeacherComment) comments.push({
    title: "Head Teacher's Comment",
    body: card.headTeacherComment || '',
    name: card.headTeacherName || '',
    signature: card.headTeacherSignature || '',
    role: 'Head Teacher',
  });
  if (layout.formMasterComment) comments.push({
    title: "Form Master's Comment",
    body: classTeacherComment,
    name: classTeacherName,
    signature: classTeacherSignature,
    role: 'Form Master',
  });
  if (layout.formMistressComment) comments.push({
    title: "Form Mistress's Comment",
    body: classTeacherComment,
    name: classTeacherName,
    signature: classTeacherSignature,
    role: 'Form Mistress',
  });
  if (layout.principalComment) comments.push({
    title: "Principal's Comment",
    body: card.principalComment || '',
    name: signature.name || school.principal || 'The Principal',
    signature: layout.principalSignature ? signature.image : '',
    role: 'Principal',
  });
  if (comments.length) {
    const gap = 8;
    const columns = Math.min(3, comments.length);
    const cw = (width - gap * (columns - 1)) / columns;
    const ch = 88;
    const rows = Math.ceil(comments.length / columns);
    const baseY = y();
    ensure(doc, state, rows * ch + (rows - 1) * gap + 8);
    const panelY = y();
    comments.forEach((c, i) => {
      const col = i % columns;
      const row = Math.floor(i / columns);
      const x = left + col * (cw + gap);
      const top = panelY + row * (ch + gap);
      panelTitle(doc, c.title, x, top, cw, 20);
      txt(doc, c.body || 'Comment: __________________________', x + 3, top + 22, cw - 6, 29, {
        size: 6.3, color: TEXT, valign: 'top', pad: 3,
      });
      txt(doc, c.name ? `Name: ${c.name}` : 'Name: __________________', x + 3, top + 51, cw - 6, 12, {
        size: 6.5, color: MUTED, pad: 3,
      });
      if (c.signature) {
        try {
          const b = Buffer.from(c.signature.split(',')[1], 'base64');
          doc.image(b, x + cw - 76, top + 42, { fit: [70, 24] });
        } catch { /* leave a signing line */ }
      }
      doc.moveTo(x + 5, top + 69).lineTo(x + cw - 5, top + 69)
        .lineWidth(.5).strokeColor(LINE).stroke();
      txt(doc, 'Signature: __________________', x + 3, top + 69, cw - 6, 10, {
        size: 6.2, color: MUTED, pad: 3,
      });
      txt(doc, 'Date: __________________', x + 3, top + 78, cw - 6, 9, {
        size: 6.8, color: MUTED, pad: 4,
      });
    });
    setY(panelY + rows * ch + (rows - 1) * gap + 8);
  } else if (layout.principalSignature) {
    ensure(doc, state, 60);
    const sw = 190; const sx = left + width - sw;
    if (signature.image) { try { const b = Buffer.from(signature.image.split(',')[1], 'base64'); doc.image(b, sx, y(), { fit: [sw, 34] }); } catch { /* optional */ } }
    doc.moveTo(sx, y() + 38).lineTo(sx + sw, y() + 38).lineWidth(.5).strokeColor(LINE).stroke();
    txt(doc, signature.name || 'The Principal', sx, y() + 39, sw, 13, { size: 7.2, bold: true, align: 'center' });
    txt(doc, 'Principal', sx, y() + 51, sw, 10, { size: 6.8, color: MUTED, align: 'center' });
    setY(y() + 62);
  }

  if (report.pendingSubjects?.length) {
    ensure(doc, state, 20);
    txt(doc, `Results for ${report.pendingSubjects.join(', ')} are awaiting approval and are not shown.`, left, y(), width, 18, { size: 6.8, italic: true, color: MUTED });
    setY(y() + 18);
  }

  // Minimal footer; no enclosing sheet border.
  ensure(doc, state, 20);
  const footerY = y() + 5;
  doc.moveTo(left + 80, footerY).lineTo(left + width - 80, footerY).lineWidth(1).strokeColor(GREEN).stroke();
  txt(doc, 'Together for a Brighter Future', left + 80, footerY + 1, width - 160, 15, { size: 7.8, bold: true, italic: true, color: DARK, align: 'center' });

}

export function streamReportPdf(res, { school, report, cards, fileName }) {
  const safeName = String(fileName || 'report-card').replace(/[^\w\- ]+/g, '').trim() || 'report-card';
  const doc = new PDFDocument({ size: 'A4', margins: PAGE, info: { Title: `Report card - ${safeName}`, Author: school.schoolName } });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${safeName}.pdf"`);
  res.setHeader('Cache-Control', 'no-store');
  doc.pipe(res);
  (cards || []).forEach((card, index) => { if (index) doc.addPage(); drawCard(doc, school, report, card); });
  doc.end();
}
