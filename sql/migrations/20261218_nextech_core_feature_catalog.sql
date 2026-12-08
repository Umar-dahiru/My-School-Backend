-- Publish canonical Nextech modules as inactive catalogue entries.
-- The platform operator must set term pricing and explicitly activate each module.
begin;
insert into saas_features (feature_key, name, description, price_per_term, currency, is_active)
values
  ('student_management', 'Student Management', 'Register, import, update, and manage student records.', 0, 'NGN', false),
  ('teacher_management', 'Teacher Management', 'Add, manage, and assign teachers to school classes and subjects.', 0, 'NGN', false),
  ('staff_management', 'Staff Management', 'Add and manage additional school administrator accounts.', 0, 'NGN', false),
  ('exam_papers', 'Examination Papers', 'Create, submit, manage, and export examination papers.', 0, 'NGN', false),
  ('attendance', 'Attendance Management', 'Manage daily attendance and term attendance summaries.', 0, 'NGN', false),
  ('school_analytics', 'School Analytics', 'Access whole-school summary reports and analytics.', 0, 'NGN', false),
  ('sms_messaging', 'SMS Messaging', 'Send and manage school SMS messages and SMS announcement delivery.', 0, 'NGN', false),
  ('email_messaging', 'Email Messaging', 'Send school announcements and transactional school email communications.', 0, 'NGN', false),
  ('document_designer', 'Document Designer', 'Create, validate, version, and publish school academic document templates.', 0, 'NGN', false),
  ('ai_assistant', 'AI Assistant', 'Generate teacher-reviewed academic comment drafts using the approved AI provider.', 0, 'NGN', false)
on conflict (feature_key) do nothing;
commit;
