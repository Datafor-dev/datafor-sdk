import type { RunStatus } from './types.js';

/** Base class of every error this SDK throws. */
export class DataforError extends Error {
  override name = 'DataforError';
}

/** The API answered with an error status. Subclasses below cover the statuses the API uses. */
export class APIError extends DataforError {
  override name = 'APIError';
  /** HTTP status code. */
  readonly status: number;
  /** Error code from the body's `error` field, e.g. `payment_required`. */
  readonly code: string | undefined;
  /** ID of the run, when the error is about one. Quote it when you contact support. */
  readonly correlationId: string | undefined;
  /** ID of the credit charge, when one was made. */
  readonly transactionId: string | undefined;
  /** `true` when the credits held for the run were given back. */
  readonly refunded: boolean;
  /** The parsed response body (or its text when it was not JSON). */
  readonly body: unknown;

  constructor(status: number, body: unknown, message?: string) {
    const fields = asRecord(body);
    super(message ?? stringField(fields, 'message') ?? `Request failed with status ${status}`);
    this.status = status;
    this.code = stringField(fields, 'error');
    this.correlationId = stringField(fields, 'correlation_id');
    this.transactionId = stringField(fields, 'transaction_id');
    this.refunded = fields?.refunded === true;
    this.body = body;
  }
}

/** 400: the request body was malformed or the script name is unknown. */
export class BadRequestError extends APIError {
  override name = 'BadRequestError';
}

/** 401: the API key is missing, wrong or revoked. */
export class AuthenticationError extends APIError {
  override name = 'AuthenticationError';
}

/** 402: not enough credits for this run. Nothing was charged. */
export class InsufficientCreditsError extends APIError {
  override name = 'InsufficientCreditsError';
  /** Credit balance when the run was refused. */
  readonly balance: number | undefined;
  /** Credits this run needed. */
  readonly costPerRun: number | undefined;

  constructor(status: number, body: unknown, message?: string) {
    super(status, body, message);
    const fields = asRecord(body);
    this.balance = numberField(fields, 'balance');
    this.costPerRun = numberField(fields, 'cost_per_run');
  }
}

/** 404: no such run or script. */
export class NotFoundError extends APIError {
  override name = 'NotFoundError';
}

/** 429: too many requests. */
export class RateLimitError extends APIError {
  override name = 'RateLimitError';
  /** Seconds the server asked to wait (from the Retry-After header), if it said. */
  readonly retryAfter: number | undefined;

  constructor(status: number, body: unknown, message?: string, retryAfter?: number) {
    super(status, body, message);
    this.retryAfter = retryAfter;
  }
}

/** 500 (and other 5xx without a class of their own): the worker failed. Credits are refunded. */
export class InternalServerError extends APIError {
  override name = 'InternalServerError';
}

/** 502: the target site blocked the request. Credits are refunded. */
export class SiteBlockedError extends APIError {
  override name = 'SiteBlockedError';
}

/** 504: the worker timed out. Credits are refunded. */
export class GatewayTimeoutError extends APIError {
  override name = 'GatewayTimeoutError';
}

/** No response arrived: the network failed or the connection dropped. */
export class APIConnectionError extends DataforError {
  override name = 'APIConnectionError';
}

/** The client-side time limit ran out: a request took longer than `timeout`, or `runs.wait()` waited too long. */
export class APITimeoutError extends APIConnectionError {
  override name = 'APITimeoutError';
  /** The run being waited for, when `runs.wait()` timed out. */
  readonly correlationId: string | undefined;

  constructor(message: string, options?: { cause?: unknown; correlationId?: string }) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.correlationId = options?.correlationId;
  }
}

/** The call was cancelled through its `signal`. */
export class APIUserAbortError extends DataforError {
  override name = 'APIUserAbortError';

  constructor(message = 'Request was aborted', options?: { cause?: unknown }) {
    super(message, options);
  }
}

/** `runs.wait()` saw the run fail. Failed runs are refunded. */
export class RunFailedError extends DataforError {
  override name = 'RunFailedError';
  readonly correlationId: string;
  /** The run's `error_message`. */
  readonly errorMessage: string | undefined;
  /** The run as last fetched. */
  readonly run: RunStatus<unknown>;

  constructor(run: RunStatus<unknown>) {
    super(`Run ${run.correlation_id} failed${run.error_message ? `: ${run.error_message}` : ''}`);
    this.correlationId = run.correlation_id;
    this.errorMessage = run.error_message;
    this.run = run;
  }
}

/** @internal The error for an HTTP error response, by status. */
export function createAPIError(
  status: number,
  body: unknown,
  message?: string,
  retryAfterSeconds?: number,
): APIError {
  switch (status) {
    case 400:
      return new BadRequestError(status, body, message);
    case 401:
      return new AuthenticationError(status, body, message);
    case 402:
      return new InsufficientCreditsError(status, body, message);
    case 404:
      return new NotFoundError(status, body, message);
    case 429:
      return new RateLimitError(status, body, message, retryAfterSeconds);
    case 502:
      return new SiteBlockedError(status, body, message);
    case 504:
      return new GatewayTimeoutError(status, body, message);
    default:
      return status >= 500 ? new InternalServerError(status, body, message) : new APIError(status, body, message);
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function stringField(fields: Record<string, unknown> | undefined, key: string): string | undefined {
  const value = fields?.[key];
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function numberField(fields: Record<string, unknown> | undefined, key: string): number | undefined {
  const value = fields?.[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}
