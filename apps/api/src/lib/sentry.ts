import * as Sentry from '@sentry/node';
import { env } from '../config/env.js';

let enabled = false;

/**
 * Starts Sentry error reporting when SENTRY_DSN is set. Without a DSN it does nothing.
 * Request bodies, cookies and auth headers are stripped before anything leaves the server.
 */
export function initSentry(service: 'api' | 'worker'): void {
  if (enabled || !env.SENTRY_DSN) return;
  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.SENTRY_ENVIRONMENT || env.NODE_ENV,
    tracesSampleRate: env.SENTRY_TRACES_SAMPLE_RATE,
    sendDefaultPii: false,
    initialScope: { tags: { service } },
    beforeSend(event) {
      if (event.request) {
        delete event.request.data;
        delete event.request.cookies;
        if (event.request.headers) {
          for (const name of Object.keys(event.request.headers)) {
            if (/authorization|cookie|x-api-key|signature|secret|token/i.test(name)) {
              delete event.request.headers[name];
            }
          }
        }
      }
      return event;
    },
  });
  enabled = true;
}

export function sentryEnabled(): boolean {
  return enabled;
}

export function captureError(err: unknown, context?: Record<string, unknown>): void {
  if (!enabled) return;
  Sentry.withScope((scope) => {
    if (context) scope.setContext('details', context);
    Sentry.captureException(err);
  });
}

export async function flushSentry(timeoutMs = 2_000): Promise<void> {
  if (!enabled) return;
  await Sentry.flush(timeoutMs).catch(() => false);
}
