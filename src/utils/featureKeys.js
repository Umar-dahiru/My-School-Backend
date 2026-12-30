/**
 * Canonical backend feature keys used by school subscriptions.
 * Keep these identifiers stable once schools have active subscriptions.
 */
export const FEATURE_KEYS = Object.freeze({
  STUDENT_MANAGEMENT: 'student_management',
  TEACHER_MANAGEMENT: 'teacher_management',
  STAFF_MANAGEMENT: 'staff_management',
  EXAM_PAPERS: 'exam_papers',
  ATTENDANCE: 'attendance',
  SCHOOL_ANALYTICS: 'school_analytics',
  SMS_MESSAGING: 'sms_messaging',
  EMAIL_MESSAGING: 'email_messaging',
  DOCUMENT_DESIGNER: 'document_designer',
  AI_ASSISTANT: 'ai_assistant',
  STUDENT_PASSPORT_PHOTOS: 'student_passport_photos',
  RESULT_QR_VERIFICATION: 'result_qr_verification',
  PARENT_SCHOOL_CHAT: 'parent_school_chat',
});

export const FEATURE_DEFINITIONS = Object.freeze([
  Object.freeze({
    key: FEATURE_KEYS.STUDENT_MANAGEMENT,
    name: 'Student Management',
    description: 'Register, import, update, and manage student records.',
    routes: Object.freeze(['/api/students']),
  }),
  Object.freeze({
    key: FEATURE_KEYS.TEACHER_MANAGEMENT,
    name: 'Teacher Management',
    description: 'Add, manage, and assign teachers to school classes and subjects.',
    routes: Object.freeze(['/api/teachers']),
  }),
  Object.freeze({
    key: FEATURE_KEYS.STAFF_MANAGEMENT,
    name: 'Staff Management',
    description: 'Add and manage additional school administrator accounts.',
    routes: Object.freeze(['/api/admins']),
  }),
  Object.freeze({
    key: FEATURE_KEYS.EXAM_PAPERS,
    name: 'Examination Papers',
    description: 'Create, submit, manage, and export examination papers.',
    routes: Object.freeze(['/api/exam-papers']),
  }),
  Object.freeze({
    key: FEATURE_KEYS.ATTENDANCE,
    name: 'Attendance Management',
    description: 'Manage daily attendance and term attendance summaries.',
    routes: Object.freeze(['/api/attendance', '/api/term-attendance']),
  }),
  Object.freeze({
    key: FEATURE_KEYS.SCHOOL_ANALYTICS,
    name: 'School Analytics',
    description: 'Access whole-school summary reports and analytics.',
    routes: Object.freeze(['/api/school-report', '/api/overview']),
  }),
  Object.freeze({
    key: FEATURE_KEYS.SMS_MESSAGING,
    name: 'SMS Messaging',
    description: 'Retired from the MVP; SMS send and announcement delivery endpoints return HTTP 410.',
    routes: Object.freeze(['/api/sms', '/api/announcements (when channels.sms=true)', '/api/announcements/:id/send (when smsRequested=true)', '/api/announcements/:id/sms', '/api/announcements/:id/sms-fallback', '/api/announcements/:id/sms-status']),
  }),
  Object.freeze({
    key: FEATURE_KEYS.DOCUMENT_DESIGNER,
    name: 'Document Designer',
    description: 'Create, validate, version, and publish school academic document templates.',
    routes: Object.freeze(['/api/document-templates']),
  }),
  Object.freeze({
    key: FEATURE_KEYS.AI_ASSISTANT,
    name: 'AI Assistant',
    description: 'Generate teacher-reviewed academic comment drafts using the approved free AI provider.',
    routes: Object.freeze(['/api/ai']),
  }),
  Object.freeze({
    key: FEATURE_KEYS.STUDENT_PASSPORT_PHOTOS,
    name: 'Student Passport Photos',
    description: 'Upload and display student passport photographs.',
    routes: Object.freeze(['/api/students/:id/photo']),
  }),
  Object.freeze({
    key: FEATURE_KEYS.RESULT_QR_VERIFICATION,
    name: 'Result QR Verification',
    description: 'Verify published result sheets using secure QR links.',
    routes: Object.freeze(['/api/report-verification']),
  }),
  Object.freeze({
    key: FEATURE_KEYS.PARENT_SCHOOL_CHAT,
    name: 'Parent-School Chat',
    description: 'Private, tenant-scoped conversations between approved parents and their child’s teacher or school office.',
    routes: Object.freeze(['/api/parent-school-chat/schools/:schoolId/conversations', '/api/parent-school-chat/schools/:schoolId/conversations/:conversationId/messages']),
  }),
  Object.freeze({
    key: FEATURE_KEYS.EMAIL_MESSAGING,
    name: 'Email Messaging',
    description: 'Send school announcements and transactional school email communications.',
    routes: Object.freeze(['/api/announcements (when channels.email=true)', '/api/announcements/:id/send (when emailRequested=true)', '/api/announcements/email-test', '/api/announcements/:id/email']),
  }),
]);
