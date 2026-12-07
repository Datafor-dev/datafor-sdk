import {
  APIConnectionError,
  APITimeoutError,
  APIUserAbortError,
  DataforError,
  createAPIError,
} from './errors.js';
import { ScriptMethods, type ScriptName, type ScriptParams } from './generated/scripts.js';
import {
  MAX_TIMER_MS,
  backoffDelay,
  describeFetchError,
  isConnectFailure,
  parseRetryAfter,
  readEnv,
  sleep,
} from './internal/utils.js';
import { Runs } from './resources/runs.js';
import { Scripts } from './resources/scripts.js';
import type {
  GetOptions,
  QueryParams,
  RequestOptions,
  RunAccepted,
  RunOptions,
  RunResponse,
  RunResult,
} from './types.js';
import { VERSION } from './version.js';

export const DEFAULT_BASE_URL = 'https://api.datafor.dev';
const DEFAULT_TIMEOUT_MS = 300_000;
const DEFAULT_MAX_RETRIES = 2;
/** A Retry-After longer than this is not waited out: the error is thrown instead. */
const MAX_RETRY_AFTER_MS = 60_000;
const USER_AGENT = `datafor-node/${VERSION}`;

const MISSING_KEY_MESSAGE =
  'Missing API key. Pass { apiKey } to new Datafor() or set the DATAFOR_API_KEY environment variable. ' +
  'Create a key at https://app.datafor.dev/api-keys';

/** A fetch function. The global `fetch` fits; pass your own for proxies or tests. */
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** Options for `new Datafor()`. */
export interface ClientOptions {
  /** Your API key (`sk_...`). Defaults to the DATAFOR_API_KEY environment variable. */
  apiKey?: string;
  /** API base URL. Defaults to DATAFOR_BASE_URL, then https://api.datafor.dev. */
  baseURL?: string;
  /** Time limit for each request attempt, in milliseconds. Default 300000 (5 minutes). */
  timeout?: number;
  /** How many times to retry a failed request when that is safe. Default 2. */
  maxRetries?: number;
  /** Custom fetch implementation. Defaults to the global `fetch`. */
  fetch?: Fetch;
}

/** Params type for a script name: typed for known scripts, a plain object for any other. */
export type ParamsFor<N extends string> = N extends ScriptName ? ScriptParams[N] : Record<string, unknown>;

type Method = 'GET' | 'POST';

interface RequestInput extends RequestOptions {
  body?: unknown;
  query?: QueryParams;
}

/**
 * Client for the datafor.dev API.
 *
 * ```ts
 * import Datafor from 'datafor-sdk';
 *
 * const client = new Datafor(); // reads DATAFOR_API_KEY
 * const serp = await client.googleSerp({ query: 'running shoes', country: 'de' });
 * console.log(serp.result);
 * ```
 */
export class Datafor extends ScriptMethods {
  /** API base URL, without a trailing slash. */
  readonly baseURL: string;
  /** Time limit for each request attempt, in milliseconds. */
  readonly timeout: number;
  /** Retries for a failed request when that is safe. */
  readonly maxRetries: number;
  /** Async runs: status, result and waiting. */
  readonly runs: Runs;
  /** The scripts you can run, with parameters and costs. */
  readonly scripts: Scripts;

  readonly #apiKey: string;
  readonly #fetch: Fetch;

  constructor(options: ClientOptions = {}) {
    super();
    const apiKey = (options.apiKey ?? readEnv('DATAFOR_API_KEY'))?.trim();
    if (!apiKey) throw new DataforError(MISSING_KEY_MESSAGE);
    this.#apiKey = apiKey;

    this.baseURL = (options.baseURL ?? readEnv('DATAFOR_BASE_URL') ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    try {
      new URL(this.baseURL);
    } catch {
      throw new DataforError(`Invalid baseURL: ${JSON.stringify(this.baseURL)}`);
    }

    this.timeout = checkTimeout(options.timeout ?? DEFAULT_TIMEOUT_MS, 'timeout');
    this.maxRetries = checkRetries(options.maxRetries ?? DEFAULT_MAX_RETRIES, 'maxRetries');

    const fetchImpl = options.fetch ?? (globalThis.fetch as Fetch | undefined);
    if (typeof fetchImpl !== 'function') {
      throw new DataforError('No global fetch found. Use Node.js 20 or later, or pass { fetch } to new Datafor().');
    }
    // Called unbound: some runtimes reject a fetch called as another object's method.
    this.#fetch = (url, init) => fetchImpl(url, init);

    this.runs = new Runs(this);
    this.scripts = new Scripts(this);
  }

  /**
   * Runs any script by name. Known scripts get typed params; any other name takes a
   * plain object, so scripts added to the API after this SDK version still work.
   *
   * Resolves to the finished run ({@link RunResult}; the data is in `.result`), or with
   * `{ async: true }` to a {@link RunAccepted} whose `correlation_id` you pass to
   * `client.runs.wait()`.
   *
   * ```ts
   * const page = await client.run('url_scraper', { url: 'https://example.com' });
   * ```
   */
  run<N extends ScriptName | (string & {}), O extends RunOptions = {}>(
    name: N,
    params: ParamsFor<N>,
    options?: O,
  ): Promise<RunResponse<O>> {
    return this._runScript(name, params as object, options) as Promise<RunResponse<O>>;
  }

  /**
   * GET any API path with your key, retries and error handling. Resolves to the parsed JSON.
   *
   * ```ts
   * const { items } = await client.get<{ items: unknown[] }>('/v1/scripts');
   * ```
   */
  get<T = unknown>(path: string, options: GetOptions = {}): Promise<T> {
    return this.#request<T>('GET', path, options);
  }

  /**
   * POST a JSON body to any API path with your key, retries and error handling.
   * Resolves to the parsed JSON. POST requests follow the same no-double-charge retry
   * rules as runs.
   */
  post<T = unknown>(path: string, body?: unknown, options: RequestOptions = {}): Promise<T> {
    return this.#request<T>('POST', path, { ...options, body });
  }

  /** @internal Sends POST /v1/run. The script methods and `run()` go through here. */
  protected override _runScript(
    name: string,
    params: object,
    options?: RunOptions,
  ): Promise<RunResult | RunAccepted> {
    if (typeof name !== 'string' || name === '') {
      return Promise.reject(new DataforError('A script name is required, e.g. "google_serp".'));
    }
    const { async: runAsync, ...requestOptions } = options ?? {};
    const body = { script_name: name, params: params ?? {}, ...(runAsync ? { async: true } : {}) };
    return this.#request('POST', '/v1/run', { ...requestOptions, body });
  }

  async #request<T>(method: Method, path: string, input: RequestInput): Promise<T> {
    const url = this.#url(path, input.query);
    const maxRetries = checkRetries(input.maxRetries ?? this.maxRetries, 'maxRetries');
    const timeout = checkTimeout(input.timeout ?? this.timeout, 'timeout');
    const headers: Record<string, string> = {
      accept: 'application/json',
      'user-agent': USER_AGENT,
      'x-api-key': this.#apiKey,
    };
    let body: string | undefined;
    if (input.body !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(input.body);
    }

    for (let attempt = 0; ; attempt++) {
      const canRetry = attempt < maxRetries;
      let response: Response;
      let text: string;
      try {
        ({ response, text } = await this.#send(url, { method, headers, body }, timeout, input.signal));
      } catch (error) {
        if (canRetry && isRetryableFailure(method, error)) {
          await sleep(backoffDelay(attempt), input.signal);
          continue;
        }
        throw error;
      }

      const parsed = parseJSON(text);
      if (response.ok) {
        if (parsed === INVALID_JSON) {
          throw new DataforError(`The API returned invalid JSON (HTTP ${response.status}) for ${method} ${path}`);
        }
        return parsed as T;
      }

      const retryAfter = parseRetryAfter(response.headers.get('retry-after'));
      const error = createAPIError(
        response.status,
        parsed === INVALID_JSON ? text : parsed,
        parsed === INVALID_JSON || parsed === undefined
          ? `HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''}`
          : undefined,
        retryAfter === undefined ? undefined : Math.ceil(retryAfter / 1000),
      );
      if (canRetry && isRetryableStatus(method, response.status, parsed)) {
        const delay = retryAfter ?? backoffDelay(attempt);
        if (delay <= MAX_RETRY_AFTER_MS) {
          await sleep(delay, input.signal);
          continue;
        }
      }
      throw error;
    }
  }

  /** One attempt: fetch and read the body within `timeout`. */
  async #send(
    url: string,
    init: { method: Method; headers: Record<string, string>; body: string | undefined },
    timeout: number,
    signal: AbortSignal | undefined,
  ): Promise<{ response: Response; text: string }> {
    if (signal?.aborted) throw new APIUserAbortError();
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeout);
    const onAbort = () => controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const response = await this.#fetch(url, { ...init, signal: controller.signal });
      const text = await response.text();
      return { response, text };
    } catch (error) {
      if (signal?.aborted) throw new APIUserAbortError('Request was aborted', { cause: error });
      if (timedOut) {
        throw new APITimeoutError(`Request timed out after ${timeout} ms: ${init.method} ${url}`, { cause: error });
      }
      throw new APIConnectionError(`Connection error: ${describeFetchError(error)} (${init.method} ${url})`, {
        cause: error,
      });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  #url(path: string, query?: QueryParams): string {
    if (typeof path !== 'string' || !path.startsWith('/')) {
      throw new DataforError(`Path must start with "/", e.g. "/v1/scripts" (got ${JSON.stringify(path)})`);
    }
    const url = new URL(this.baseURL + path);
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
    }
    return url.toString();
  }
}

/**
 * Whether to retry after no response arrived. GET: always. POST: only when the
 * connection was never made. After a timeout or a dropped connection the run may
 * still be going on the server, and sending it again would charge twice.
 */
function isRetryableFailure(method: Method, error: unknown): boolean {
  if (error instanceof APIUserAbortError) return false;
  if (error instanceof APITimeoutError) return method === 'GET';
  if (error instanceof APIConnectionError) return method === 'GET' || isConnectFailure(error.cause);
  return false;
}

/**
 * Whether to retry an error status. 408, 409 and 429 mean the request was not run.
 * Other 5xx: GET always; POST only when the body says `refunded: true`, i.e. the
 * run failed and its credits came back.
 */
function isRetryableStatus(method: Method, status: number, body: unknown): boolean {
  if (status === 408 || status === 409 || status === 429) return true;
  if (status < 500) return false;
  if (method === 'GET') return true;
  return body !== null && typeof body === 'object' && (body as { refunded?: unknown }).refunded === true;
}

const INVALID_JSON = Symbol('invalid JSON');

function parseJSON(text: string): unknown {
  if (text.trim() === '') return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return INVALID_JSON;
  }
}

function checkTimeout(value: number, name: string): number {
  if (typeof value !== 'number' || !(value > 0)) {
    throw new DataforError(`${name} must be a positive number of milliseconds (got ${String(value)})`);
  }
  return Math.min(value, MAX_TIMER_MS);
}

function checkRetries(value: number, name: string): number {
  if (!Number.isInteger(value) || value < 0) {
    throw new DataforError(`${name} must be a whole number, 0 or more (got ${String(value)})`);
  }
  return value;
}
