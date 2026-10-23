import 'dotenv/config';


/**
 * Read a required environment variable or stop with a clear message.
 */
function required(name) {
  const value = process.env[name];

  if (!value) {
    throw new Error(`Missing ${name}. Copy .env.example to .env and fill it in.`);
  }

  return value;
}


const databaseUrl = required('DATABASE_URL');
const jwtSecret = required('JWT_SECRET');


// A very common mistake: leaving the [ ] brackets around the password.
if (/[\[\]]/.test(databaseUrl)) {
  throw new Error(
    'DATABASE_URL still contains square brackets. ' +
    'Replace [YOUR-PASSWORD] with your real password and remove the brackets.'
  );
}

if (jwtSecret.length < 16) {
  throw new Error('JWT_SECRET must be at least 16 characters long.');
}


// SSL is required by Supabase. Turn it on automatically for hosted databases.
const sslSetting = process.env.DATABASE_SSL ?? process.env.PGSSL;
const isHostedDatabase = /supabase\.(co|com)|neon\.tech|render\.com/.test(databaseUrl);
const useSsl = sslSetting ? sslSetting === 'true' : isHostedDatabase;


export const config = {
  port: Number(process.env.PORT) || 3000,
  isProduction: process.env.NODE_ENV === 'production',

  databaseUrl,
  databaseSsl: useSsl,

  jwtSecret,
  jwtExpires: process.env.JWT_EXPIRES || '8h',

  corsOrigins: (process.env.CORS_ORIGIN || 'http://localhost:8080')
    .split(',')
    .map((origin) => origin.trim()),

  defaultTeacherPassword: process.env.DEFAULT_TEACHER_PASSWORD || 'teacher123',
  allowDemoReset: process.env.ALLOW_DEMO_RESET === 'true',

  // Email for parent announcements. "gmail" uses a Gmail app password;
  // "brevo" is an alternative that works on hosts that block SMTP.
  email: {
    provider: process.env.EMAIL_PROVIDER || 'gmail',
    from: process.env.EMAIL_FROM || process.env.GMAIL_USER || '',
    gmailUser: process.env.GMAIL_USER || '',
    gmailAppPassword: (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, ''),
    brevoApiKey: process.env.BREVO_API_KEY || '',

    // Emails are sent in blocks of at most this many addresses (100 is the limit).
    blockSize: Math.min(100, Math.max(1, Number(process.env.EMAIL_BLOCK_SIZE) || 100)),
  },
};
