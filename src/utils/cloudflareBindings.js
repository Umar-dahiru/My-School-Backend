import { AsyncLocalStorage } from 'node:async_hooks';

const workerBindings = new AsyncLocalStorage();

/**
 * Expose request-scoped Cloudflare bindings to Express routes without storing
 * request-specific bindings in process-wide mutable state.
 */
export function runWithWorkerBindings(bindings, callback) {
  return workerBindings.run(bindings || null, callback);
}

export function currentWorkerBindings() {
  return workerBindings.getStore() || null;
}
