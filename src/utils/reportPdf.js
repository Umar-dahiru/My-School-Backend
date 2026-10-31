import PDFDocument from 'pdfkit';
import { gradeKey } from './grading.js';

// -------------------------------------------------------------
// REPORT CARD DESIGN CONFIGURATION
// -------------------------------------------------------------

const GREEN = '#087866';
const DARK = '#07594f';
const PALE = '#eaf5f2';
const PALE2 = '#f5faf8';
const LINE = '#b9d9d2';
const TEXT = '#123d3a';
const MUTED = '#52716d';
const WHITE = '#ffffff';
const RED = '#e5384f';
const AMBER = '#f5b50a';

const PAGE = { top: 24, bottom: 24, left: 24, right: 24 };

const FALLBACK_HEADER = {
  title: 'STUDENT REPORT CARD',
  motto: '',
  phone: '',
  email: '',
  showLogo: true,
};

const MAX_MARKS = { ca1: 10, ca2: 10, ca3: 10, exam: 70, total: 100 };


// -------------------------------------------------------------
// GENERAL HELPERS
// -------------------------------------------------------------

function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
}

function longDate(value) {
  if (!value) return '-';
  return new Date(`${value}T12:00:00`).toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function shortDate(value) {
  const d = value ? new Date(`${value}T12:00:00`) : new Date();
  return d.toLocaleDateString('en-GB');
}

function money(amount) {
  return `NGN ${Number(amount).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

// Pass mark comes from the saved grading snapshot (grade E minimum).
const passMark = (r) =>
  r.gradingSnapshot?.grades?.find((g) => g.grade === 'E')?.min ?? 40;


// -------------------------------------------------------------
// TEXT, SHAPES AND ICONS
// -------------------------------------------------------------

function txt(doc, value, x, y, w, h, opts = {}) {
  const {
    size = 8.5,
    bold = false,
    color = TEXT,
    align = 'left',
    valign = 'center',
    pad = 5,
    italic = false,
  } = opts;

  doc
    .font(italic ? 'Helvetica-Oblique' : bold ? 'Helvetica-Bold' : 'Helvetica')
    .fontSize(size)
    .fillColor(color);

  const text = String(value ?? '-');

  const th = doc.heightOfString(text, {
    width: Math.max(1, w - pad * 2),
    align,
    lineGap: 0,
  });

  const ty = valign === 'top' ? y + pad : y + Math.max(2, (h - th) / 2);

  doc.text(text, x + pad, ty, {
    width: Math.max(1, w - pad * 2),
    align,
    lineGap: 0,
    ellipsis: true,
  });
}

/**
 * Vector icons drawn on a 24 x 24 grid, then scaled to `size`.
 * No image files or icon fonts needed.
 */
const ICON_PATHS = {
  person:
    'M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z',
  cap:
    'M5 13.18v4L12 21l7-3.82v-4L12 17l-7-3.82zM12 3L1 9l11 6 9-4.91V17h2V9L12 3z',
  pin:
    'M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z',
  phone:
    'M6.62 10.79c1.44 2.83 3.76 5.14 6.59 6.59l2.2-2.2c.27-.27.67-.36 1.02-.24 1.12.37 2.33.57 3.57.57.55 0 1 .45 1 1V20c0 .55-.45 1-1 1-9.39 0-17-7.61-17-17 0-.55.45-1 1-1h3.5c.55 0 1 .45 1 1 0 1.25.2 2.45.57 3.57.11.35.03.74-.25 1.02l-2.2 2.2z',
  star:
    'M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z',
  body1: 'M2 21c0-3.6 3-5.8 6-5.8s6 2.2 6 5.8z',
  body2: 'M15.5 21c0-2.2 1-3.8 2.2-4.6 2.8 0 4.8 1.6 4.8 4.6z',
};

function icon(doc, name, x, y, size, color = WHITE, bg = WHITE) {
  doc.save().translate(x, y).scale(size / 24);

  switch (name) {
    case 'person':
    case 'cap':
    case 'phone':
    case 'star':
      doc.path(ICON_PATHS[name]).fill(color);
      break;

    case 'pin':
      doc.path(ICON_PATHS.pin).fill(color, 'evenodd');
      break;

    case 'book':
      doc
        .moveTo(2, 5).lineTo(11, 6.5).lineTo(11, 20).lineTo(2, 18.5)
        .closePath().fill(color);
      doc
        .moveTo(22, 5).lineTo(13, 6.5).lineTo(13, 20).lineTo(22, 18.5)
        .closePath().fill(color);
      break;

    case 'calendar':
      doc.roundedRect(3, 5, 18, 16, 2).fill(color);
      doc.rect(7, 2, 2.4, 5).fill(color);
      doc.rect(14.6, 2, 2.4, 5).fill(color);
      [
        [6.5, 10], [10.8, 10], [15.1, 10],
        [6.5, 14.5], [10.8, 14.5], [15.1, 14.5],
      ].forEach(([a, b]) => doc.rect(a, b, 2.4, 2.4).fill(bg));
      break;

    case 'mail':
      doc.roundedRect(2, 5, 20, 14, 2).fill(color);
      doc
        .moveTo(3.5, 7).lineTo(12, 13.5).lineTo(20.5, 7)
        .lineWidth(1.6).strokeColor(bg).stroke();
      break;

    case 'doc':
      doc
        .moveTo(5, 2).lineTo(14, 2).lineTo(20, 8).lineTo(20, 22).lineTo(5, 22)
        .closePath().fill(color);
      doc.rect(8, 12, 9, 1.8).fill(bg);
      doc.rect(8, 16, 9, 1.8).fill(bg);
      break;

    case 'chart':
      doc.rect(3, 12, 4.5, 9).fill(color);
      doc.rect(9.8, 6, 4.5, 15).fill(color);
      doc.rect(16.5, 2, 4.5, 19).fill(color);
      break;

    case 'users':
      doc.circle(8, 8, 3.6).fill(color);
      doc.circle(17.5, 9, 3).fill(color);
      doc.path(ICON_PATHS.body1).fill(color);
      doc.path(ICON_PATHS.body2).fill(color);
      break;

    default:
      break;
  }

  doc.restore();
}

function pill(doc, label, cx, cy, w, h, fill, size = 7) {
  doc
    .save()
    .fillColor(fill)
    .roundedRect(cx - w / 2, cy - h / 2, w, h, h / 2)
    .fill()
    .restore();

  txt(doc, label, cx - w / 2, cy - h / 2, w, h, {
    size,
    bold: true,
    color: WHITE,
    align: 'center',
    pad: 1,
  });
}

function panelTitle(doc, title, x, y, w, h = 22, iconName = null) {
  doc.save().fillColor(GREEN).roundedRect(x, y, w, h, 5).fill().restore();

  let pad = 8;

  if (iconName) {
    icon(doc, iconName, x + 8, y + (h - 13) / 2, 13, WHITE, GREEN);
    pad = 26;
  }

  txt(doc, title.toUpperCase(), x, y, w, h, {
    size: 8.2,
    bold: true,
    color: WHITE,
    pad,
  });
}

function boxOutline(doc, x, y, w, h) {
  doc
    .save()
    .lineWidth(0.8)
    .strokeColor(LINE)
    .roundedRect(x, y, w, h, 5)
    .stroke()
    .restore();
}

function sigImage(doc, data, x, y, w, h) {
  if (!data) return;

  try {
    doc.image(Buffer.from(String(data).split(',')[1], 'base64'), x, y, {
      fit: [w, h],
    });
  } catch {
    // Signature is optional.
  }
}

function ensure(doc, state, height) {
  const bottom = doc.page.height - PAGE.bottom;

  if (state.y + height > bottom) {
    doc.addPage();
    state.y = PAGE.top;
  }
}


// -------------------------------------------------------------
// MAIN REPORT CARD DRAWING FUNCTION
// -------------------------------------------------------------

function drawCard(doc, school, report, card) {
  const state = { y: PAGE.top };

  const y = () => state.y;
  const setY = (value) => {
    state.y = value;
  };

  const left = PAGE.left;
  const width = doc.page.width - PAGE.left - PAGE.right;

  const extras = report.extras || {};
  const header = extras.header || FALLBACK_HEADER;
  const period = extras.period || {};
  const fee = extras.fee || {};

  const signature = extras.signature || {
    name: school.principal || 'The Principal',
    image: '',
  };

  const layout = {
    header: true,
    studentInfo: true,
    subjectResults: true,
    subjectSummary: true,
    attendanceSummary: true,
    gradeKey: true,
    parentInfo: true,
    classTeacherComment: true,
    assistantClassTeacherComment: true,
    principalComment: true,
    principalSignature: true,
    ...(extras.layout || {}),
  };

  const student = card.student || {};
  const records = card.records || [];


  // -----------------------------------------------------------
  // 1. SCHOOL HEADER  (logo | name + contacts | student photo)
  // -----------------------------------------------------------

  if (layout.header) {
    const top = y();
    const logoSize = 70;
    const photoW = 70;
    const photoH = 78;
    const px = left + width - photoW;

    // Logo
    let logoOk = false;

    if (header.showLogo && school.logo) {
      try {
        const b = Buffer.from(school.logo.split(',')[1], 'base64');
        doc.image(b, left, top, { fit: [logoSize, logoSize] });
        logoOk = true;
      } catch {
        // Continue without logo.
      }
    }

    // Student photo box (optional)
    doc.save().fillColor(PALE).roundedRect(px, top, photoW, photoH, 6).fill().restore();

    let photoOk = false;
    const photo = student.photo || student.image;

    if (photo) {
      try {
        doc.image(Buffer.from(String(photo).split(',')[1], 'base64'), px + 2, top + 2, {
          fit: [photoW - 4, photoH - 4],
          align: 'center',
          valign: 'center',
        });
        photoOk = true;
      } catch {
        // Fall back to placeholder.
      }
    }

    if (!photoOk) {
      icon(doc, 'person', px + (photoW - 38) / 2, top + 8, 38, '#a9c2bd');
      txt(doc, 'STUDENT PHOTO', px, top + 50, photoW, 10, {
        size: 6.3,
        color: MUTED,
        align: 'center',
        pad: 1,
      });
      txt(doc, '(Optional)', px, top + 60, photoW, 10, {
        size: 6.3,
        color: MUTED,
        align: 'center',
        pad: 1,
      });
    }

    doc
      .save()
      .lineWidth(0.9)
      .strokeColor(LINE)
      .roundedRect(px, top, photoW, photoH, 6)
      .stroke()
      .restore();

    // Centre text block
    const x = left + (logoOk ? logoSize + 8 : 0);
    const w = width - (logoOk ? logoSize + 8 : 0) - (photoW + 8);

    const name = String(school.schoolName || '').toUpperCase();
    doc.font('Helvetica-Bold').fontSize(14);
    const nh = doc.heightOfString(name, { width: w - 4 }) + 4;

    txt(doc, name, x, top, w, nh, {
      size: 14,
      bold: true,
      color: DARK,
      align: 'center',
      pad: 2,
    });

    let yy = top + nh;

    if (header.motto) {
      txt(doc, header.motto, x, yy, w, 15, {
        size: 9.5,
        italic: true,
        color: GREEN,
        align: 'center',
      });
      yy += 15;
    }

    // Address (left) and phone / email (right)
    if (school.address || header.phone || header.email) {
      const rowTop = yy + 3;
      const leftW = w * 0.54;

      if (school.address) {
        icon(doc, 'pin', x + 2, rowTop + 2, 12, GREEN);
        txt(doc, school.address, x + 14, rowTop, leftW - 14, 32, {
          size: 7.4,
          color: MUTED,
          pad: 2,
        });
      }

      if (header.phone || header.email) {
        doc
          .moveTo(x + leftW, rowTop + 2)
          .lineTo(x + leftW, rowTop + 30)
          .lineWidth(0.5)
          .strokeColor(LINE)
          .stroke();

        let cy = rowTop;

        if (header.phone) {
          icon(doc, 'phone', x + leftW + 8, cy + 2, 11, GREEN);
          txt(doc, header.phone, x + leftW + 22, cy, w - leftW - 22, 15, {
            size: 7.6,
            color: TEXT,
            pad: 2,
          });
          cy += 16;
        }

        if (header.email) {
          icon(doc, 'mail', x + leftW + 8, cy + 2, 11, GREEN, WHITE);
          txt(doc, header.email, x + leftW + 22, cy, w - leftW - 22, 15, {
            size: 7.4,
            color: TEXT,
            pad: 2,
          });
        }
      }

      yy = rowTop + 33;
    }

    setY(Math.max(yy, top + photoH) + 6);

    // Title banner with document icon
    const bh = 44;

    doc.save().fillColor(GREEN).roundedRect(left, y(), width, bh, 7).fill().restore();

    const title = String(header.title || FALLBACK_HEADER.title).toUpperCase();
    doc.font('Helvetica-Bold').fontSize(15);
    const tw = doc.widthOfString(title);

    icon(doc, 'doc', left + width / 2 - tw / 2 - 30, y() + 7, 22, WHITE, GREEN);

    txt(doc, title, left + 5, y() + 3, width - 10, 24, {
      size: 15,
      bold: true,
      color: WHITE,
      align: 'center',
    });

    txt(doc, `${report.term}   |   ${report.year} Session`, left + 5, y() + 25, width - 10, 15, {
      size: 9.5,
      bold: true,
      color: WHITE,
      align: 'center',
    });

    setY(y() + bh + 8);
  }


  // -----------------------------------------------------------
  // 2. STUDENT INFORMATION  (icon + label + value)
  // -----------------------------------------------------------

  if (layout.studentInfo) {
    const dob = student.dateOfBirth || student.dob || '';

    const fields = [
      ['person', 'Student Name:', student.name],
      ['cap', 'Class:', report.class?.name],
      ['person', 'Gender:', student.gender],
      ['doc', 'Admission No.:', student.admissionNo],
      ['calendar', 'Date of Birth:', dob || '—'],
      ['star', 'Position:', card.position ? ordinal(card.position) : '—'],
      ['calendar', 'Term:', report.term],
    ];

    const weights = [1.5, 0.95, 0.95, 1.1];
    const wSum = weights.reduce((a, b) => a + b, 0);
    const cws = weights.map((n) => (width * n) / wSum);

    const cols = 4;
    const rh = 34;
    const boxH = rh * 2 + 10;

    ensure(doc, state, boxH + 8);

    const top = y();

    doc
      .save()
      .fillColor(PALE2)
      .strokeColor(LINE)
      .lineWidth(0.8)
      .roundedRect(left, top, width, boxH, 6)
      .fillAndStroke()
      .restore();

    // Row divider
    doc
      .moveTo(left + 8, top + 5 + rh)
      .lineTo(left + width - 8, top + 5 + rh)
      .lineWidth(0.4)
      .strokeColor(LINE)
      .stroke();

    fields.forEach(([ic, label, value], i) => {
      const row = Math.floor(i / cols);
      const col = i % cols;

      const xx = left + cws.slice(0, col).reduce((a, b) => a + b, 0);
      const yy = top + 5 + row * rh;
      const cw = cws[col];

      icon(doc, ic, xx + 9, yy + (rh - 17) / 2, 17, GREEN, PALE2);

      txt(doc, label, xx + 30, yy + 3, cw - 32, 12, {
        size: 7.4,
        color: MUTED,
        pad: 0,
      });

      txt(doc, value || '-', xx + 30, yy + 15, cw - 32, 16, {
        size: 8.4,
        bold: true,
        color: DARK,
        pad: 0,
      });

      if (col > 0) {
        doc
          .moveTo(xx, yy + 5)
          .lineTo(xx, yy + rh - 5)
          .lineWidth(0.4)
          .strokeColor(LINE)
          .stroke();
      }
    });

    setY(top + boxH + 8);
  }


  // -----------------------------------------------------------
  // 3. SUBJECT RESULTS TABLE
  // -----------------------------------------------------------

  if (layout.subjectResults) {
    const rowH = 22;
    const headH = 30;

    const sameSnapshot =
      records.length < 2 ||
      records.every(
        (record) =>
          JSON.stringify(record.gradingSnapshot || null) ===
          JSON.stringify(records[0].gradingSnapshot || null)
      );

    const commonMax = records[0]?.maxMarks || MAX_MARKS;

    const label = (name, field) => {
      const maximum = sameSnapshot ? commonMax[field] : null;
      return maximum == null ? name : `${name}\n(${maximum})`;
    };

    // Exactly seven requested columns. Keep the original table styling and sizing rules.
    const cols = [
      ['Subject', 2.35, 'left'],
      [label('CA1', 'ca1'), 0.72, 'center'],
      [label('CA2', 'ca2'), 0.72, 'center'],
      [label('CA3', 'ca3'), 0.72, 'center'],
      [label('Exam', 'exam'), 0.82, 'center'],
      ['Grade', 0.72, 'center'],
      ['Remark', 1.75, 'left'],
    ];

    const totalWeight = cols.reduce((sum, c) => sum + c[1], 0);
    const widths = cols.map((c) => (width * c[1]) / totalWeight);

    const drawHead = () => {
      doc.save().fillColor(DARK).rect(left, y(), width, headH).fill().restore();

      let xx = left;

      cols.forEach(([heading, , align], i) => {
        txt(doc, heading, xx, y(), widths[i], headH, {
          size: 7,
          bold: true,
          color: WHITE,
          align,
          pad: 3,
        });
        xx += widths[i];
      });

      setY(y() + headH);
    };

    ensure(doc, state, 22 + headH + rowH + 30);

    panelTitle(doc, 'Subject Results', left, y(), width, 22, 'book');
    setY(y() + 24);

    drawHead();

    if (!records.length) {
      txt(doc, 'No assessment records for this term yet.', left, y(), width, 27, {
        size: 9,
        italic: true,
        color: MUTED,
        align: 'center',
      });
      setY(y() + 27);
    }

    const scoreCell = (record, field) => {
      const maximum = record.maxMarks?.[field] ?? 0;
      return maximum === 0 ? '—' : record[field] ?? '—';
    };

    records.forEach((record, index) => {
      if (y() + rowH > doc.page.height - PAGE.bottom) {
        doc.addPage();
        setY(PAGE.top);
        drawHead();
      }

      // The remark comes from the saved grading snapshot through gradeFor()
      // in the report route. No separate Pass/Fail status is printed here.
      const values = [
        record.subject,
        scoreCell(record, 'ca1'),
        scoreCell(record, 'ca2'),
        scoreCell(record, 'ca3'),
        scoreCell(record, 'exam'),
        record.grade || '-',
        record.remark || '-',
      ];

      let xx = left;

      values.forEach((value, i) => {
        txt(doc, value, xx, y(), widths[i], rowH, {
          size: i === 6 ? 7 : 7.5,
          bold: i === 5,
          align: cols[i][2],
          pad: 3,
        });

        xx += widths[i];
      });

      setY(y() + rowH);
    });


    setY(y() + 8);
  }


  // -----------------------------------------------------------
  // 4. SUMMARY PANELS
  // -----------------------------------------------------------

  const panels = [];

  if (layout.subjectSummary) {
    const passedCount = records.filter((r) => Number(r.total) >= passMark(r)).length;
    const failedCount = records.length - passedCount;
    const subjectCount = card.subjectsCount ?? records.length;

    const avg = card.average == null ? null : Number(card.average);

    const status =
      avg == null
        ? { pill: 'Not Available', color: AMBER }
        : avg >= 70
          ? { pill: 'Excellent', color: GREEN }
          : avg >= 50
            ? { pill: 'Satisfactory', color: GREEN }
            : { pill: 'Needs Improvement', color: RED };

    panels.push({
      type: 'kv',
      title: 'Subject Performance Summary',
      icon: 'chart',
      labelRatio: 0.52,
      rows: [
        ['Total Subjects', subjectCount],
        ['Subjects Passed', passedCount],
        ['Subjects Failed', failedCount],
        ['Overall Total', `${card.total} / ${Number(subjectCount || 0) * 100}`],
        ['Average', avg == null ? '-' : avg.toFixed(1)],
        ['Grade', card.grade || '-'],
        ['Position in Class', card.position ? `${ordinal(card.position)} of ${card.of}` : 'N/A'],
        ...(card.gradeScaleVaries ? [['Grade scale', 'Saved rules']] : []),
        ['Performance Status', status],
      ],
    });
  }

  if (layout.attendanceSummary) {
    const a = card.attendance;

    const status =
      a?.percent == null
        ? { pill: 'Not Available', color: AMBER }
        : a.percent >= 75
          ? { pill: 'Satisfactory', color: GREEN }
          : { pill: 'Needs Review', color: RED };

    panels.push({
      type: 'kv',
      title: 'Attendance Summary',
      icon: 'calendar',
      labelRatio: 0.55,
      rows: [
        ['Days School Opened', a ? a.opened : '—'],
        ['Days Present', a ? a.present : '—'],
        ['Days Absent', a ? a.absent : '—'],
        ['Attendance (%)', a?.percent == null ? '—' : `${a.percent}%`],
        ['Status', status],
      ],
    });
  }

  if (layout.gradeKey) {
    const groups = new Map();

    records.forEach((record) => {
      const snapshot = record.gradingSnapshot || null;
      const key = JSON.stringify(snapshot);

      if (!groups.has(key)) groups.set(key, { snapshot, subjects: [] });
      groups.get(key).subjects.push(record.subject);
    });

    if (groups.size <= 1) {
      const snapshot = groups.values().next().value?.snapshot || null;

      panels.push({
        type: 'key',
        title: 'Key to Grades',
        icon: 'star',
        rows: gradeKey(snapshot).map((g) => [`${g.range}`, g.grade, g.remark]),
      });
    } else {
      const rows = [];

      for (const group of groups.values()) {
        const name = [...new Set(group.subjects)].join(', ');

        gradeKey(group.snapshot).forEach((g) => {
          rows.push([`${name}: ${g.range}`, `${g.grade} — ${g.remark}`]);
        });
      }

      panels.push({
        type: 'kv',
        title: 'Grade keys by subject sheet',
        icon: 'star',
        labelRatio: 0.62,
        rows,
      });
    }
  }

  if (panels.length) {
    const gap = 8;
    const panelW = (width - gap * (panels.length - 1)) / panels.length;
    const maxRows = Math.max(...panels.map((p) => p.rows.length));
    const headH = 22;
    const baseRow = Math.max(14, Math.min(16, 120 / maxRows));
    const bodyH = maxRows * baseRow;

    ensure(doc, state, headH + bodyH + 10);

    const top = y();

    panels.forEach((p, pi) => {
      const px = left + pi * (panelW + gap);
      const rh = bodyH / p.rows.length; // shorter panels stretch to match

      // Body rows
      p.rows.forEach((row, ri) => {
        const ry = top + headH + ri * rh;

        doc
          .save()
          .fillColor(ri % 2 === 0 ? PALE2 : WHITE)
          .rect(px, ry, panelW, rh)
          .fill()
          .restore();

        doc
          .moveTo(px, ry + rh)
          .lineTo(px + panelW, ry + rh)
          .lineWidth(0.3)
          .strokeColor(LINE)
          .stroke();

        if (p.type === 'key') {
          const [range, grade, remark] = row;
          const c1 = panelW * 0.34;
          const c2 = panelW * 0.16;

          txt(doc, range, px, ry, c1, rh, { size: 7.4, color: MUTED, pad: 8 });
          txt(doc, grade, px + c1, ry, c2, rh, {
            size: 8,
            bold: true,
            align: 'center',
            pad: 2,
          });
          txt(doc, remark, px + c1 + c2, ry, panelW - c1 - c2, rh, {
            size: 7.4,
            pad: 6,
          });
        } else {
          const [lab, value] = row;
          const lw = panelW * p.labelRatio;

          txt(doc, lab, px, ry, lw, rh, { size: 7.2, color: MUTED, pad: 7 });

          if (value && typeof value === 'object') {
            doc.font('Helvetica-Bold').fontSize(6.8);
            const pw = Math.min(
              panelW - lw - 6,
              doc.widthOfString(value.pill) + 16
            );

            pill(doc, value.pill, px + lw + (panelW - lw) / 2, ry + rh / 2, pw, Math.min(13, rh - 3), value.color, 6.8);
          } else {
            txt(doc, value, px + lw, ry, panelW - lw, rh, {
              size: 7.4,
              bold: true,
              align: 'center',
              pad: 4,
            });
          }
        }
      });

      panelTitle(doc, p.title, px, top, panelW, headH, p.icon);
      boxOutline(doc, px, top, panelW, headH + bodyH);
    });

    setY(top + headH + bodyH + 10);
  }


  // -----------------------------------------------------------
  // 5. IMPORTANT INFORMATION FOR PARENTS
  // -----------------------------------------------------------

  if (layout.parentInfo) {
    const notices = [];

    if (period.schoolCloses) {
      notices.push(['School closes on:', longDate(period.schoolCloses)]);
    }

    if (period.nextTermBegins) {
      notices.push(['School resumes on:', longDate(period.nextTermBegins)]);
    }

    if (fee.amount != null || fee.note) {
      notices.push([
        `Next term school fees (${report.class?.level || ''}):`,
        [fee.amount != null ? money(fee.amount) : '', fee.note]
          .filter(Boolean)
          .join(' — '),
      ]);
    }

    if (period.notice) {
      notices.push(['Notice to parents:', period.notice]);
    }

    if (notices.length) {
      const headH = 22;
      const rh = 19;

      ensure(doc, state, headH + notices.length * rh + 10);

      const top = y();

      notices.forEach(([lab, value], i) => {
        const ry = top + headH + i * rh;

        doc
          .save()
          .fillColor(i % 2 === 0 ? PALE2 : WHITE)
          .rect(left, ry, width, rh)
          .fill()
          .restore();

        txt(doc, lab, left, ry, width * 0.3, rh, { size: 8, color: MUTED, pad: 8 });
        txt(doc, value, left + width * 0.3, ry, width * 0.7, rh, {
          size: 8.2,
          bold: true,
          pad: 8,
        });
      });

      panelTitle(
        doc,
        'Important Information for Parents / Guardians',
        left,
        top,
        width,
        headH,
        'users'
      );

      boxOutline(doc, left, top, width, headH + notices.length * rh);

      setY(top + headH + notices.length * rh + 10);
    }
  }


  // -----------------------------------------------------------
  // 6. COMMENT BOXES  (class teacher | assistant | principal)
  // -----------------------------------------------------------
  //
  // DATA MAPPING: reads card.comments.classTeacher / .assistant / .principal
  // Each one: { name, comment, signature (data URL), date }.
  // Change the lookups below if your API uses other field names.

  const comments = card.comments || {};

  const boxes = [
    layout.classTeacherComment && {
      key: 'classTeacher',
      title: "Class Teacher's Comment",
      nameLabel: 'Teacher:',
      fallbackName: report.class?.teacher,
      showSig: true,
    },
    layout.assistantClassTeacherComment && {
      key: 'assistant',
      title: "Assist Class Teacher's Comment",
      nameLabel: 'Name:',
      showSig: true,
    },
    layout.principalComment && {
      key: 'principal',
      title: "Principal's Comment",
      nameLabel: 'Principal:',
      fallbackName: signature.name,
      fallbackImage: signature.image,
      showSig: layout.principalSignature,
    },
  ].filter(Boolean);

  if (boxes.length) {
    const gap = 8;
    const bw = (width - gap * (boxes.length - 1)) / boxes.length;
    const headH = 22;
    const bodyH = 98;

    ensure(doc, state, headH + bodyH + 10);

    const top = y();

    boxes.forEach((b, i) => {
      const c = comments[b.key] || {};
      const bx = left + i * (bw + gap);
      const by = top + headH;

      doc.save().fillColor(PALE2).rect(bx, by, bw, bodyH).fill().restore();

      // Comment text
      txt(doc, c.comment || '', bx, by + 2, bw, 38, {
        size: 7.6,
        valign: 'top',
        pad: 8,
      });

      // Name
      txt(doc, b.nameLabel, bx, by + 42, 46, 13, { size: 7.4, color: MUTED, pad: 8 });