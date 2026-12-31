import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import morgan from 'morgan';
import { config } from './config.js';
import { queryOne } from './db.js';
import { createDatabaseReadinessHandler } from './utils/databaseReadiness.js';
import { hostnameFromOrigin, resolveSchoolByHostname } from './utils/schoolDomain.js';
import { authenticate, requireSchoolMembership, academicCoordinatorReadOnly, platformAdminOnly } from './middleware/auth.js';
import { requireSubscriptionAccess, requireTier } from './middleware/tierAccess.js';
import { errorHandler, notFound, httpError } from './middleware/errors.js';

import authRoutes from './routes/auth.js';
import parentAuthRoutes from './routes/parentAuth.js';
import parentLinkRoutes from './routes/parentLinks.js';
import publicSchoolApplicationRoutes from './routes/publicSchoolApplications.js';
import publicFeaturesRoutes from './routes/publicFeatures.js';
import brandingRoutes from './routes/branding.js';
import dashboardRoutes from './routes/dashboard.js';
import studentRoutes from './routes/students.js';
import profilePhotoRoutes from './routes/profilePhotos.js';
import teacherRoutes from './routes/teachers.js';
import adminAccountRoutes from './routes/admins.js';
import promotionRoutes from './routes/promotions.js';
import announcementRoutes from './routes/announcements.js';
import assignmentRoutes from './routes/assignments.js';
import classRoutes from './routes/classes.js';
import sectionRoutes from './routes/sections.js';
import subjectRoutes from './routes/subjects.js';
import assessmentRoutes from './routes/assessments.js';
import reportRoutes from './routes/reports.js';
import reportVerificationRoutes from './routes/reportVerification.js';
import reportSettingsRoutes from './routes/reportSettings.js';
import activityRoutes from './routes/activity.js';
import settingsRoutes from './routes/settings.js';
import gradingConfigRoutes from './routes/gradingConfig.js';
import adminRoutes from './routes/admin.js';
import attendanceRoutes from './routes/attendance.js';
import termAttendanceRoutes from './routes/termAttendance.js';
import examRoutes from './routes/exams.js';
import schoolReportRoutes from './routes/schoolReport.js';
import resultsRoutes from './routes/results.js';
import messagingRoutes from './routes/messaging.js';
import smsRoutes from './routes/sms.js';
import overviewRoutes from './routes/overview.js';
import platformRoutes from './routes/platform.js';
import { createPlatformBillingRouter } from './routes/platformBilling.js';
import subscriptionAccessRoutes from './routes/subscriptionAccess.js';
import schoolFeatureRoutes from './routes/schoolFeatures.js';
import documentTemplateRoutes from './routes/documentTemplates.js';
import { createAiRouter } from './routes/ai.js';
import { createBillingRouter } from './routes/billing.js';
import { createParentSchoolChatRouter } from './routes/parentSchoolChat.js';


const app = express();

// Render runs behind one trusted reverse proxy. This also lets express-rate-limit
// identify client IPs correctly from the forwarded request headers.
app.set('trust proxy', 1);


// ---------- Security and request handling ----------
app.use(helmet());
const corsOrigin = (origin, callback) => {
  if (!origin) return callback(null, false);
  if (config.corsOrigins.includes(origin)) return callback(null, true);

  const hostname = hostnameFromOrigin(origin);
  if (!hostname) return callback(null, false);

  resolveSchoolByHostname(hostname)
    .then((school) => callback(null, Boolean(school)))
    .catch((error) => callback(error));
};

app.use(cors({ origin: corsOrigin, credentials: true }));
app.use(express.json({ limit: '2mb' }));

if (!config.isProduction) {
  app.use(morgan('dev'));
}


// ---------- Public routes ----------
// A simple root response keeps generic uptime probes from receiving a 404.
app.get('/', (_req, res) => {
  res.json({ ok: true, service: 'Nextech SMS API' });
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});

app.get('/api/health/db', createDatabaseReadinessHandler(queryOne));
app.use('/verify', reportVerificationRoutes);
app.use('/api/verify', reportVerificationRoutes);

app.use('/api/auth', authRoutes);
app.use('/api/auth', parentAuthRoutes);
app.use('/api/public/school-applications', publicSchoolApplicationRoutes);
app.use('/api/public', publicFeaturesRoutes);
app.use('/api/public', brandingRoutes);
app.use('/api/platform/billing', authenticate, platformAdminOnly, createPlatformBillingRouter());
app.use('/api/platform', authenticate, platformAdminOnly, platformRoutes);
// Parent-school chat authenticates both parent identities and school memberships;
// the router establishes tenant context only after checking the relevant link.
app.use('/api/parent-school-chat', authenticate, createParentSchoolChatRouter());


// ---------- Everything below needs a valid login token ----------
app.use('/api', authenticate, requireSchoolMembership, academicCoordinatorReadOnly, requireSubscriptionAccess, requireTier(1));
app.use('/api/subscription', subscriptionAccessRoutes);
app.use('/api/parent-links', parentLinkRoutes);
app.use('/api/billing', createBillingRouter());

app.use('/api/dashboard', dashboardRoutes);
app.use('/api/students', studentRoutes);
app.use('/api/profile-photos', profilePhotoRoutes);
app.use('/api/teachers', teacherRoutes);
app.use('/api/admins', adminAccountRoutes);
app.use('/api/promotions', promotionRoutes);
app.use('/api/announcements', messagingRoutes);
app.use('/api/sms', smsRoutes);
app.use('/api/announcements', announcementRoutes);
app.use('/api/assignments', assignmentRoutes);
app.use('/api/classes', classRoutes);
app.use('/api/sections', sectionRoutes);
app.use('/api/subjects', subjectRoutes);
app.use('/api/assessments', assessmentRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/report-settings', reportSettingsRoutes);
app.use('/api/activity', activityRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/grading-config', gradingConfigRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/attendance', attendanceRoutes);
app.use('/api/term-attendance', termAttendanceRoutes);
app.use('/api/exam-papers', examRoutes);
app.use('/api/school-report', schoolReportRoutes);
app.use('/api/results', resultsRoutes);
app.use('/api/overview', overviewRoutes);
// Legacy per-feature ordering is retained in the database for history, but the
// MVP exposes only the three subscription tiers to schools.
app.use('/api/school-features', (_req, _res, next) => {
  next(httpError(410, 'Per-feature billing has been retired. Choose a Nextech subscription tier instead.'));
});
app.use('/api/document-templates', documentTemplateRoutes);
app.use('/api/ai', createAiRouter({ aiConfig: config.ai }));


// ---------- Errors ----------
app.use(notFound);
app.use(errorHandler);


export default app;
