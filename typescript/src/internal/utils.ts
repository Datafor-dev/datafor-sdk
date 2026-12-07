import { APIUserAbortError } from '../errors.js';

/** An environment variable in Node, Bun or Deno; `undefined` when unset or empty. */
export function readEnv(name: string): string | undefined {
  const g = globalThis as {
    process?: { env?: Record<string, string | undefined> };
    Deno?: { env?: { get(name: string): string | undefined } };
  };
  let value = g.process?.env?.[name];
  if (value === undefined && g.Deno?.env) {
    try {
      value = g.Deno.env.get(name);
    } catch {
      // No --allow-env: treat as unset.
    }
  }
  value = value?.trim();
  return value ? value : undefined;
}

/** setTimeout fires at once for delays over 2^31-1 ms, so keep below that. */
export const MAX_TIMER_MS = 2_147_483_647;

/** Waits `ms`; rejects with APIUserAbortError when `signal` aborts. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new APIUserAbortError());
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new APIUserAbortError());
    };
    const timer = setTimeout(
      () => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      },
      Math.min(Math.max(ms, 0), MAX_TIMER_MS),
    );
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

const INITIAL_RETRY_DELAY_MS = 500;
const MAX_RETRY_DELAY_MS = 8_000;

/** Exponential backoff with jitter: about 0.5 s, 1 s, 2 s, ... capped at 8 s. */
export function backoffDelay(retryIndex: number): number {
  const base = Math.min(INITIAL_RETRY_DELAY_MS * 2 ** retryIndex, MAX_RETRY_DELAY_MS);
  return base * (1 - Math.random() * 0.25);
}

/** Milliseconds from a Retry-After header (seconds or an HTTP date), or `undefined`. */
export function parseRetryAfter(value: string | null): number | undefined {
  if (value === null) return undefined;
  const text = value.trim();
  if (/^\d+(\.\d+)?$/.test(text)) return Number(text) * 1000;
  const date = Date.parse(text);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

// Errors that mean the connection was never made, so the request never reached the
// server. Node (undici) puts the code on error.cause; Bun on the error itself.
const CONNECT_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'EADDRNOTAVAIL',
  'UND_ERR_CONNECT_TIMEOUT',
  'ConnectionRefused',
  'FailedToOpenSocket',
]);
// Deno reports connect failures in the message only.
const CONNECT_ERROR_MESSAGE = /\(Connect\)|tcp connect error|dns error|connection refused/i;

/** True when `error` shows the request never reached the server (safe to send again). */
export function isConnectFailure(error: unknown): boolean {
  const seen = new Set<unknown>();
  const queue = [error];
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === null || typeof current !== 'object' || seen.has(current)) continue;
    seen.add(current);
    const { code, message, cause, errors } = current as {
      code?: unknown;
      message?: unknown;
      cause?: unknown;
      errors?: unknown;
    };
    if (typeof code === 'string' && CONNECT_ERROR_CODES.has(code)) return true;
    if (typeof message === 'string' && CONNECT_ERROR_MESSAGE.test(message)) return true;
    queue.push(cause);
    if (Array.isArray(errors)) queue.push(...errors);
  }
  return false;
}

/** A short reason for a failed fetch, e.g. "ECONNREFUSED" rather than "fetch failed". */
export function describeFetchError(error: unknown): string {
  let current: unknown = error;
  let detail: string | undefined;
  for (let depth = 0; depth < 5 && current !== null && typeof current === 'object'; depth++) {
    const { code, message, cause } = current as { code?: unknown; message?: unknown; cause?: unknown };
    if (typeof code === 'string') {
      if (typeof message !== 'string' || !message) return code;
      return message.includes(code) ? message : `${code}: ${message}`;
    }
    if (typeof message === 'string' && message) detail = message;
    current = cause;
  }
  return detail ?? String(error);
}
