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

// AI is opt-in and pinned to one approved free-tier Gemini model. Do not add
// paid models or automatic provider fallback to this configuration.
const aiProvider = (process.env.AI_PROVIDER || 'gemini').toLowerCase();
const aiModel = process.env.AI_MODEL || 'gemini-3.8-flash';
if (aiProvider !== 'gemini') {
  throw new Error('AI_PROVIDER must be gemini. Alternate providers are not enabled.');
}
if (aiModel !== 'gemini-3.8-flash') {
  throw new Error('AI_MODEL must be gemini-3.8-flash. Only the approved free-tier model is enabled.');
}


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

  // Development-only fallback; production teacher creation requires an explicit password.
  defaultTeacherPassword: process.env.DEFAULT_TEACHER_PASSWORD || 'teacher123',
  allowDemoReset: process.env.ALLOW_DEMO_RESET === 'true',

  // The public address of this API (for example https://my-school.onrender.com). Optional.
  // It lets the school logo appear in emails sent through Brevo.
  publicUrl: (process.env.PUBLIC_API_URL || '').replace(/\/+$/, ''),

  // Email for announcements.
  //   "brevo"  free, 300 emails a day, works over the web (recommended)
  //   "gmail"  a Gmail app password (500 a day, but often blocked on hosting services)
  email: (() => {
    const provider = (process.env.EMAIL_PROVIDER || 'gmail').toLowerCase();

    // The most addresses one email may hold. Brevo allows 99 recipients when a file is attached.
    const providerMax = provider === 'brevo' ? 50 : 100;

    // Most free plans stop after a number of emails a day. 0 = no limit.
    const defaultDaily = provider === 'brevo' ? 300 : 400;

    return {
      provider,
      from: process.env.EMAIL_FROM || process.env.GMAIL_USER || '',
      gmailUser: process.env.GMAIL_USER || '',
      gmailAppPassword: (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, ''),
      brevoApiKey: process.env.BREVO_API_KEY || '',
      brevoUrl: process.env.BREVO_API_URL || 'https://api.brevo.com/v3/smtp/email',
      blockSize: Math.min(providerMax, Math.max(1, Number(process.env.EMAIL_BLOCK_SIZE) || providerMax)),
      dailyLimit: process.env.EMAIL_DAILY_LIMIT === undefined
        ? defaultDaily
        : Math.max(0, Number(process.env.EMAIL_DAILY_LIMIT) || 0),
    };
  })(),

  // AI drafting is disabled until explicitly enabled and a Gemini API key is supplied.
  // The provider gateway allows only the approved free-tier model and has no paid fallback.
  ai: {
    enabled: process.env.AI_ENABLED === 'true',
    provider: aiProvider,
    apiKey: process.env.GEMINI_API_KEY || '',
    model: aiModel,
    maxOutputTokens: Math.min(800, Math.max(32, Number(process.env.AI_MAX_OUTPUT_TOKENS) || 400)),
    timeoutMs: Math.min(30000, Math.max(1000, Number(process.env.AI_TIMEOUT_MS) || 20000)),
    monthlyLimit: Math.min(500, Math.max(1, Number(process.env.AI_MONTHLY_REQUEST_LIMIT) || 50)),
    // Conservative platform-wide caps across all schools and app instances.
    // Tune below the live limits shown for this Gemini API project/model.
    globalRequestsPerMinute: Math.min(100, Math.max(1, Number(process.env.AI_GLOBAL_REQUESTS_PER_MINUTE) || 10)),
    globalRequestsPerDay: Math.min(5000, Math.max(1, Number(process.env.AI_GLOBAL_REQUESTS_PER_DAY) || 100)),
  },

  // SMS and voice calls to parents through TextFlow (textflow.ng).
  sms: {
    token: process.env.TEXTFLOW_API_TOKEN || '',
    senderId: (process.env.TEXTFLOW_SENDER_ID || 'Textflow').slice(0, 11),
    baseUrl: (process.env.TEXTFLOW_BASE_URL || 'https://textflow.ng/api/v1').replace(/\/+$/, ''),
    blockSize: Math.min(200, Math.max(1, Number(process.env.SMS_BLOCK_SIZE) || 100)),
    pricePerPage: Number(process.env.SMS_PRICE_PER_PAGE) || 7,
  },
};
