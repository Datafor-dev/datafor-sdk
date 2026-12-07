// Compile-time checks of the public types. `npm test` runs `tsc -p tsconfig.json`
// over this file; nothing here is executed. A `@ts-expect-error` line fails the
// build if it stops being an error.

import Datafor, {
  APIError,
  Datafor as NamedDatafor,
  InsufficientCreditsError,
  type CompletedRun,
  type GoogleSerpParams,
  type RunAccepted,
  type RunOptions,
  type RunResult,
  type ScriptName,
  type ScriptParams,
} from '../src/index.js';

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
function expectType<T extends true>(_value?: T): void {}

declare const client: Datafor;

async function checks(): Promise<void> {
  expectType<Equal<typeof Datafor, typeof NamedDatafor>>();

  // Generated methods: typed params, RunResult by default, RunAccepted with async.
  const serp = await client.googleSerp({ query: 'running shoes', country: 'de', pages: 2 });
  expectType<Equal<typeof serp, RunResult>>();
  serp.result.organic_results;

  const job = await client.googleSerp({ query: 'x' }, { async: true });
  expectType<Equal<typeof job, RunAccepted>>();

  const sync = await client.amazonSearch({ query: 'royal canin', country: 'de' }, { async: false, timeout: 1000 });
  expectType<Equal<typeof sync, RunResult>>();

  // @ts-expect-error query is required
  await client.googleSerp({ country: 'de' });
  // @ts-expect-error pages is a number
  await client.googleSerp({ query: 'x', pages: '2' });
  // @ts-expect-error not an Amazon marketplace
  await client.amazonSearch({ query: 'x', country: 'xx' });
  // @ts-expect-error unknown param
  await client.urlScraper({ url: 'https://example.com', nope: true });

  // run(): typed for known names, loose for any other name.
  const page = await client.run('url_scraper', { url: 'https://example.com', formats: 'markdown,links' });
  expectType<Equal<typeof page, RunResult>>();
  const accepted = await client.run('google_serp', { query: 'x' }, { async: true });
  expectType<Equal<typeof accepted, RunAccepted>>();
  await client.run('a_script_added_later', { anything: 1, goes: ['here'] });
  const dynamicName: string = 'google_serp';
  await client.run(dynamicName, { query: 'x' });

  // @ts-expect-error url is required for url_scraper
  await client.run('url_scraper', {});
  // @ts-expect-error wrong param type for a known script
  await client.run('google_serp', { query: 1 });

  const options: RunOptions = { async: Math.random() > 0.5 };
  const either = await client.run('google_serp', { query: 'x' }, options);
  expectType<Equal<typeof either, RunResult | RunAccepted>>();

  // Runs.
  const done = await client.runs.wait(job.correlation_id, { pollInterval: 2000, timeout: 600_000 });
  expectType<Equal<typeof done, CompletedRun>>();
  await client.runs.retrieve(job.correlation_id, { logs: false, signal: new AbortController().signal });

  // Scripts and the escape hatch.
  const scripts = await client.scripts.list();
  scripts[0]?.cost_per_run.toFixed();
  await client.scripts.retrieve('google_serp');
  const raw = await client.get<{ items: unknown[] }>('/v1/scripts', { maxRetries: 0 });
  raw.items.length;
  await client.post('/v1/run', { script_name: 'google_serp', params: { query: 'x' } });

  // Generated name and params maps.
  expectType<Equal<ScriptParams['google_serp'], GoogleSerpParams>>();
  const name: ScriptName = 'inditex_products';
  // @ts-expect-error not a generated script name
  const bad: ScriptName = 'zzz';
  void name;
  void bad;

  // Errors.
  try {
    await client.googleSerp({ query: 'x' });
  } catch (error) {
    if (error instanceof InsufficientCreditsError) {
      const balance: number | undefined = error.balance;
      const cost: number | undefined = error.costPerRun;
      void balance;
      void cost;
    }
    if (error instanceof APIError) {
      const fields: [number, string | undefined, string | undefined, boolean] = [
        error.status,
        error.code,
        error.correlationId,
        error.refunded,
      ];
      void fields;
    }
  }
}

void checks;
