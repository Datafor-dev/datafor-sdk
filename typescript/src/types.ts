/** Options every method accepts for one call. */
export interface RequestOptions {
  /** Time limit for each attempt, in milliseconds. Defaults to the client's `timeout` (300000). */
  timeout?: number;
  /** Retries for this call. Defaults to the client's `maxRetries` (2). */
  maxRetries?: number;
  /** Cancels the call, including any retry wait. */
  signal?: AbortSignal;
}

/** Options for `client.run()` and the script methods such as `client.googleSerp()`. */
export interface RunOptions extends RequestOptions {
  /**
   * Start the run and return right away with a `correlation_id` (a {@link RunAccepted})
   * instead of waiting for the result. Collect it later with `client.runs.wait(id)`.
   */
  async?: boolean;
}

/**
 * What a run call resolves to: a {@link RunAccepted} with `{ async: true }`, otherwise
 * a {@link RunResult}.
 */
export type RunResponse<O> = O extends { async: true }
  ? RunAccepted
  : O extends { async?: false | undefined }
    ? RunResult
    : RunResult | RunAccepted;

/** A finished run (HTTP 200 from `POST /v1/run`). */
export interface RunResult<TResult = Record<string, any>> {
  /** ID of this run. Quote it when you contact support. */
  correlation_id: string;
  /** ID of the credit charge for this run. */
  transaction_id: string;
  script_name: string;
  /** Credits charged. */
  cost: number;
  /** The script's output. */
  result: TResult;
  /** Credit balance after the charge. */
  balance_after: number;
}

/** A run started with `{ async: true }` (HTTP 202 from `POST /v1/run`). */
export interface RunAccepted {
  /** Pass it to `client.runs.wait()` or `client.runs.retrieve()`. */
  correlation_id: string;
  status: 'pending';
  /** Credit balance after the hold. */
  balance_after: number;
  /** ID of the credit charge for this run. */
  transaction_id?: string;
  script_name?: string;
  /** Credits held: the most this run can cost. The unused part is returned when it finishes. */
  cost?: number;
}

/** Run status. Statuses this SDK does not know yet are treated as still running. */
export type RunStatusValue = 'pending' | 'running' | 'completed' | 'failed' | (string & {});

/** One log line of a run. */
export interface RunLog {
  level: string;
  message: string;
  /** ISO 8601 time. */
  created_at: string;
}

/** A run's status, from `GET /v1/runs/{correlationId}`. */
export interface RunStatus<TResult = Record<string, any>> {
  correlation_id: string;
  status: RunStatusValue;
  script_name: string;
  /** Present unless the run was fetched with `logs: false`. */
  logs?: RunLog[];
  /** Present when `status` is `completed`. */
  result?: TResult;
  /** Present when `status` is `failed`. */
  error_message?: string;
}

/** A run that finished successfully, as returned by `client.runs.wait()`. */
export interface CompletedRun<TResult = Record<string, any>> extends RunStatus<TResult> {
  status: 'completed';
  result: TResult;
}

/** Options for `client.runs.retrieve()`. */
export interface RetrieveRunOptions extends RequestOptions {
  /** `false` leaves the logs out. The server includes them by default. */
  logs?: boolean;
  /** Only logs after this time. */
  since?: string | Date;
}

/** Options for `client.runs.wait()`. */
export interface WaitOptions {
  /** Time between status checks, in milliseconds. Default 2000. */
  pollInterval?: number;
  /** How long to wait for the run in total, in milliseconds. Default 600000 (10 minutes). */
  timeout?: number;
  /** Retries for each status check. Defaults to the client's `maxRetries`. */
  maxRetries?: number;
  /** Stops waiting. */
  signal?: AbortSignal;
}

/** One script parameter, as listed by `GET /v1/scripts`. */
export interface ScriptParam {
  name: string;
  type: 'string' | 'integer' | 'number' | 'boolean' | (string & {});
  required: boolean;
  description: string;
  enum?: string[];
  default?: string | number | boolean;
  minimum?: number;
  maximum?: number;
  format?: string;
}

/** A script with its parameters and credit cost, from `GET /v1/scripts`. */
export interface ScriptDefinition {
  name: string;
  description: string;
  /** Credits per billed request with default params. */
  credits_per_request: number;
  /** Most credits a run with default params costs. */
  cost_per_run: number;
  /** What one billed request is for this script. */
  billing: string;
  timeout_ms?: number;
  params: ScriptParam[];
}

/** Query string values for `client.get()`. `undefined` and `null` values are left out. */
export type QueryParams = Record<string, string | number | boolean | undefined | null>;

/** Options for `client.get()`. */
export interface GetOptions extends RequestOptions {
  query?: QueryParams;
}

// ---------------------------------------------------------------- generated metadata
// Shapes of the SCRIPTS table in generated/scripts.ts. The CLI reads it to coerce
// and check flags; it is not part of the public API.

/** @internal */
export interface ParamSpec {
  type: 'string' | 'integer' | 'number' | 'boolean' | 'array' | 'object' | 'unknown';
  required: boolean;
  description?: string;
  enum?: readonly (string | number | boolean)[];
  default?: unknown;
  minimum?: number;
  maximum?: number;
  format?: string;
  /** Item type of an array param. */
  items?: ParamSpec['type'];
  /** The CLI accepts several values: as an array, or joined into one comma-separated string. */
  list?: 'array' | 'comma';
}

/** @internal */
export interface ScriptSpec {
  /** Name of the client method. */
  method: string;
  /** The script description without its cost. */
  summary: string;
  /** The cost sentence from the spec, without the "Cost: " prefix. */
  cost?: string;
  params: Readonly<Record<string, ParamSpec>>;
}
