import * as Sentry from '@sentry/react';

/**
 * Starts browser error reporting when VITE_SENTRY_DSN is set at build time.
 * Without a DSN it does nothing. Request bodies and cookies are never sent.
 */
export function initSentry(): void {
  const dsn = import.meta.env.VITE_SENTRY_DSN as string | undefined;
  if (!dsn) return;
  Sentry.init({
    dsn,
    environment: (import.meta.env.VITE_SENTRY_ENVIRONMENT as string | undefined) || import.meta.env.MODE,
    sendDefaultPii: false,
    beforeSend(event) {
      if (event.request) {
        delete event.request.data;
        delete event.request.cookies;
      }
      return event;
    },
  });
}

export function captureError(error: unknown): void {
  Sentry.captureException(error);
}
