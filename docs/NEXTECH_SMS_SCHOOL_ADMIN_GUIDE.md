# Nextech SMS — School Administrator Guide

**Audience:** School administrators  
**Status:** Product guide draft; screens and feature availability depend on the deployed release.

## 1. Accessing your school

Your school is identified by its unique Nextech SMS School Code. Sign in with:
1. Your school's School Code.
2. Your registered email address.
3. Your password.

The school code selects the school membership for the session. A person who works with more than one school must select the correct school code when signing in.

Never share your password. If you cannot sign in, verify the school code and email first, then use the approved account-recovery process.

## 2. First-time school setup

After your school has been provisioned by the Nextech platform operator:
- Confirm the school name and contact details.
- Add the school logo and branding.
- Confirm academic year and current term.
- Configure education levels and classes.
- Configure subjects and class-subject relationships.
- Add teachers and assign their classes and subjects.
- Import or register students.
- Review admission number prefixes and uniqueness.
- Configure grading and report-card settings before teachers enter scores.
- Confirm attendance settings and report periods.

The first school administrator account must be created through the approved onboarding process. Do not use demo accounts or database seed scripts for a real school.

## 3. Managing staff

A teacher account consists of:
- A global sign-in identity.
- A teacher membership in your school.
- A school-specific employment profile.

A person may teach at more than one school. Removing them from your school removes only your school's membership; it does not delete their global sign-in account or other school memberships.

School-specific teacher details should be maintained in your school's teacher profile. Global email and password changes must use the account-level identity process.

## 4. Managing classes, subjects, and assignments

- Create classes that match your school's education structure.
- Create or select the subjects taught in each class.
- Assign teachers to the appropriate class/subject combinations.
- Ensure a selected class teacher is an active teacher in your school.
- Review assignments when staff or class structures change.

Teachers should only access academic work permitted by their active school membership and assignments.

## 5. Student records and imports

Before importing:
- Prepare the supported spreadsheet template.
- Check admission numbers for duplicates.
- Verify each student's name and class.
- Review optional contact fields.
- Confirm the target school and term before submitting.

After import, review the imported records and correct errors before academic work begins. Do not upload another school's student list into your tenant.

## 6. Grading and reports

Before the assessment period:
- Confirm grading weights for each education level.
- Confirm CA and examination totals.
- Confirm term dates and report notices.
- Configure report headers, signatures, layouts, and development assessments.
- Verify the report preview using test records before printing official reports.

A published report should reflect the approved scores and the template/configuration version used to generate it.

## 7. Attendance

Attendance workflows may include:
- Daily class attendance.
- Present, absent, late, and excused statuses.
- Term attendance summaries.
- Attendance edit requests for dates outside the normal editing window.

School administrators should review attendance corrections and term attendance submissions before the school closes its reporting period.

## 8. Results and academic approvals

Teachers enter scores only for assigned classes and subjects. Submission, review, approval, and correction workflows must follow the school's academic policy.

A correction to an approved result should retain an audit trail of the original value, new value, reason, actor, and timestamp.

## 9. Announcements and messaging

Before sending a school announcement:
- Review the audience selection.
- Preview recipient counts and available contact channels.
- Check message content and attachments.
- Confirm email/SMS provider configuration and available balance.
- Review delivery status and failures after sending.

Messaging delivery must remain restricted to your school recipients.

## 10. Optional paid features

Where the feature marketplace is available:
1. Review the feature description and term price.
2. Select the features your school wants.
3. Review the cumulative amount and billing period.
4. Submit the payment reference/evidence through the approved workflow.
5. Wait for SaaS administrator review.
6. Use the feature only after activation is approved.

A pending request does not mean a feature is active. Expiry of a paid feature must not delete data created while it was enabled.

## 11. AI-generated report comments

If the AI Report Card Comment Generator is enabled:
- Treat every generated comment as a draft.
- Check that it is accurate, appropriate, and based on the correct student.
- Edit the draft where necessary.
- Approve it yourself before it is used in the report.

AI must not change student scores, grades, attendance, or promotion decisions.

## 12. Data protection and support

- Keep staff credentials private.
- Do not export or share student information unless authorized.
- Verify recipients before sending announcements.
- Report suspected cross-school data exposure immediately.
- When contacting support, provide school code, affected screen, approximate time, and a concise description. Do not send passwords or bearer tokens.

## 13. Important availability note

This guide describes the intended school workflows. Some modules are still under development or multi-tenant validation. The live application release notes and platform operator confirmation determine which capabilities are available to your school.
