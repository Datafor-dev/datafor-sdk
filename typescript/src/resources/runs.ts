import type { Datafor } from '../client.js';
import { APITimeoutError, RunFailedError } from '../errors.js';
import { sleep } from '../internal/utils.js';
import type { CompletedRun, RetrieveRunOptions, RunStatus, WaitOptions } from '../types.js';

const DEFAULT_POLL_INTERVAL_MS = 2_000;
const DEFAULT_WAIT_TIMEOUT_MS = 600_000;

/** Runs started with `{ async: true }` (or any run, by its correlation id). */
export class Runs {
  readonly #client: Datafor;

  constructor(client: Datafor) {
    this.#client = client;
  }

  /**
   * A run's status, and its result once completed (`GET /v1/runs/{correlationId}`).
   *
   * ```ts
   * const run = await client.runs.retrieve(id, { logs: false });
   * ```
   */
  retrieve<TResult = Record<string, any>>(
    correlationId: string,
    options: RetrieveRunOptions = {},
  ): Promise<RunStatus<TResult>> {
    const { logs, since, ...requestOptions } = options;
    return this.#client.get<RunStatus<TResult>>(`/v1/runs/${encodeURIComponent(correlationId)}`, {
      ...requestOptions,
      query: {
        logs: logs === undefined ? undefined : String(logs),
        since: since instanceof Date ? since.toISOString() : since,
      },
    });
  }

  /**
   * Polls a run until it finishes and resolves to it, with the data in `.result`.
   * Throws {@link RunFailedError} if the run fails and {@link APITimeoutError} if it is
   * still going after `timeout` (default 10 minutes). Unknown statuses count as running.
   *
   * ```ts
   * const job = await client.run('google_serp', { query: 'x' }, { async: true });
   * const done = await client.runs.wait(job.correlation_id, { pollInterval: 2000 });
   * ```
   */
  async wait<TResult = Record<string, any>>(
    correlationId: string,
    options: WaitOptions = {},
  ): Promise<CompletedRun<TResult>> {
    const { pollInterval = DEFAULT_POLL_INTERVAL_MS, timeout = DEFAULT_WAIT_TIMEOUT_MS, maxRetries, signal } = options;
    const deadline = Date.now() + timeout;
    for (;;) {
      const run = await this.retrieve<TResult>(correlationId, { logs: false, maxRetries, signal });
      if (run.status === 'completed') return run as CompletedRun<TResult>;
      if (run.status === 'failed') throw new RunFailedError(run);

      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new APITimeoutError(
          `Run ${correlationId} did not finish within ${timeout} ms (last status: ${run.status})`,
          { correlationId },
        );
      }
      await sleep(Math.min(pollInterval, remaining), signal);
    }
  }
}
