import { currentWorkerBindings } from './cloudflareBindings.js';
import { clientIpKeyGenerator } from './clientIp.js';
import { httpError } from '../middleware/errors.js';

/**
 * Shared burst limiter backed by Cloudflare's native Rate Limiting binding.
 * Counts are shared between isolates within a Cloudflare location, but are
 * approximate/eventually consistent and are not global across locations.
 */
export function cloudflareRateLimit(bindingName, scope, {
  message = { error: 'Too many requests. Please try again later.' },
  retryAfterSeconds = 60,
} = {}) {
  return async function sharedRateLimit(req, res, next) {
    const binding = currentWorkerBindings()?.[bindingName];
    // Local Node/Render development has no Worker bindings; the existing
    // express-rate-limit middleware remains active there.
    if (!binding || typeof binding.limit !== 'function') return next();

    try {
      const key = String(scope) + ':' + clientIpKeyGenerator(req);
      const result = await binding.limit({ key });
      if (!result?.success) {
        res.set('Retry-After', String(retryAfterSeconds));
        return res.status(429).json(message);
      }
      return next();
    } catch {
      return next(httpError(503, 'Rate limiting is temporarily unavailable. Please try again.'));
    }
  };
}
