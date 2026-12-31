import { ZodError } from 'zod';


/**
 * Create an error that carries an HTTP status code.
 */
export function httpError(status, message, details) {
  const error = new Error(message);

  error.status = status;
  error.details = details;
  error.publicCode = typeof details?.code === 'string' ? details.code : null;

  return error;
}


export function notFound(_req, _res, next) {
  next(httpError(404, 'Route not found.'));
}


// Friendly text for the most common "already exists" problems.
const DUPLICATE_MESSAGES = {
  students_admission_no_key: 'That admission number is already used by another student.',
  users_email_unique: 'That email address is already used by another account.',
  users_phone_unique: 'That phone number is already linked to another account.',
  classes_name_key: 'A class with that name already exists.',
  subjects_name_key: 'A subject with that name already exists.',
  subjects_code_key: 'A subject with that code already exists.',
};


/**
 * One place that turns every error into a clean JSON response.
 */
function safeDiagnosticMessage(error) {
  let message = String(error?.message || '');
  message = message
    .replace(/postgres(?:ql)?:\/\/[^\s]+/gi, '[redacted database URL]')
    .replace(/bearer\s+[^\s]+/gi, 'Bearer [redacted]')
    .replace(/(password|token|secret|authorization)\s*[:=]\s*[^,\s]+/gi, '$1=[redacted]')
    .replace(/\s+/g, ' ')
    .trim();
  if (error?.code && /\b(select|insert|update|delete|alter|create|drop)\b/i.test(message)) {
    return 'Database operation failed.';
  }
  return message.slice(0, 240);
}

function safeStackFrames(error) {
  return String(error?.stack || '').split('\n').slice(1, 5)
    .map(line => line.trim().replace(/\s+/g, ' ').slice(0, 180));
}

function classifyServerError(error) {
  const message = String(error?.message || '').toLowerCase();
  if (/invalid input syntax.*uuid/.test(message)) return 'invalid_tenant_identifier';
  if (/permission denied/.test(message)) return 'database_permission_denied';
  if (/does not exist|undefined table|undefined column/.test(message)) return 'database_schema_mismatch';
  if (/connection terminated|connection timeout|econnreset|etimedout|too many clients/.test(message)) return 'database_connection_failure';
  if (/no request-scoped database client/.test(message)) return 'missing_worker_database_context';
  if (error?.code) return 'database_error';
  return 'unclassified_server_error';
}

export function errorHandler(error, req, res, _next) {
  // Request body failed validation
  if (error instanceof ZodError) {
    return res.status(400).json({
      error: 'Validation failed.',
      details: error.issues.map((issue) => ({
        field: issue.path.join('.'),
        message: issue.message,
      })),
    });
  }

  // Request body was not valid JSON
  if (error.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Request body is not valid JSON.' });
  }

  // PostgreSQL: duplicate value
  if (error.code === '23505') {
    // PostgreSQL detail strings can contain conflicting key values. Keep
    // them in server-side diagnostics only; never echo them to API clients.
    return res.status(409).json({
      error: DUPLICATE_MESSAGES[error.constraint] || 'That value already exists (duplicate).',
    });
  }

  // PostgreSQL: foreign key problem
  if (error.code === '23503') {
    return res.status(409).json({
      error: 'A referenced record does not exist, or this record is still in use by other records.',
    });
  }

  // PostgreSQL: bad data (out of range, bad id, bad date)
  if (['23514', '22P02', '22007', '22008'].includes(error.code)) {
    return res.status(400).json({ error: 'Invalid data supplied.' });
  }

  const status = error.status || 500;

  if (status === 500) {
    // Keep diagnostics in server logs only. Never return SQL details, table names,
    // constraint names, stack traces, or driver messages to the school client.
    console.error(JSON.stringify({
      event: 'api_request_error',
      requestId: req.get('cf-ray') || req.get('x-request-id') || null,
      method: req.method,
      path: req.path,
      status,
      code: error.code || null,
      schema: error.schema || null,
      table: error.table || null,
      column: error.column || null,
      constraint: error.constraint || null,
      errorClass: error.name || 'Error',
      messageCategory: classifyServerError(error),
      diagnosticMessage: safeDiagnosticMessage(error),
      stackFrames: safeStackFrames(error),
    }));
  }

  const requestId = req.get('cf-ray') || req.get('x-request-id') || null;
  return res.status(status).json({
    error: status === 500 ? 'Something went wrong on the server.' : error.message,
    ...(requestId ? { requestId } : {}),
    ...(error.publicCode ? { code: error.publicCode } : {}),
    details: error.details,
  });
}
