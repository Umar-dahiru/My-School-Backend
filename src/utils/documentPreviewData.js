export function createDocumentPreviewData() {
  return {
    school: { name: 'Nextech Demonstration School', address: 'Yola, Adamawa State', phone: '+234 800 000 0000' },
    student: {
      name: 'Amina Yusuf',
      admissionNumber: 'NXT/2026/0042',
      className: 'Primary 5',
      section: 'Primary',
    },
    academic: { year: '2026/2027', term: 'First Term' },
    teacher: { name: 'Class Teacher' },
    headTeacher: { name: 'Head Teacher' },
    principal: { name: 'The Principal' },
    attendance: { present: 58, absent: 2, late: 1, totalDays: 61 },
    report: {
      overallComment: 'A positive start. Continue practising consistently.',
      promotionStatus: 'Promoted',
    },
    development: { behaviour: 'Very Good', punctuality: 'Good' },
    results: {
      subjects: [
        { subject: { name: 'English Language', ca1: 14, ca2: 13, ca3: 14, exam: 52, total: 93, grade: 'A', remark: 'Excellent' } },
        { subject: { name: 'Mathematics', ca1: 13, ca2: 14, ca3: 13, exam: 48, total: 88, grade: 'A', remark: 'Excellent' } },
      ],
    },
  };
}
