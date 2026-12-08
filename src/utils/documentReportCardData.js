export function mapReportCardToDocumentData({ school, report, card }) {
  if (!school || !report?.class || !card?.student) {
    throw new TypeError('A complete school, report, and student card are required.');
  }

  const attendance = card.attendance || {};
  const developmentRatings = card.development?.ratings?.affective || {};
  return {
    school: {
      name: school.schoolName || '',
      address: school.address || '',
      phone: report.extras?.header?.phone || '',
    },
    student: {
      name: card.student.name || '',
      admissionNumber: card.student.admissionNo || '',
      className: report.class.name || '',
      section: report.class.level || '',
    },
    academic: { year: report.year || '', term: report.term || '' },
    teacher: { name: report.class.classTeacherName || '' },
    headTeacher: { name: card.headTeacherName || '' },
    principal: { name: report.extras?.signature?.name || school.principal || '' },
    attendance: {
      present: Number(attendance.present || 0),
      absent: Number(attendance.absent || 0),
      late: Number(attendance.late || 0),
      totalDays: Number(attendance.opened || 0),
    },
    report: {
      overallComment: card.headTeacherComment || '',
      promotionStatus: card.promotionDecision || card.promotionRecommendation || '',
    },
    development: {
      behaviour: '',
      punctuality: developmentRatings.punctuality ?? '',
    },
    results: {
      subjects: (card.records || []).map((record) => ({
        subject: {
          name: record.subject || '',
          ca1: record.ca1 ?? '',
          ca2: record.ca2 ?? '',
          ca3: record.ca3 ?? '',
          exam: record.exam ?? '',
          total: record.total ?? '',
          grade: record.grade || '',
          remark: record.remark || '',
        },
      })),
    },
  };
}
