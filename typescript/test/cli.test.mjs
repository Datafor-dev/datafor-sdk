import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, beforeEach, describe, test } from 'node:test';

import { API_KEY, runCli, runResult, startServer } from './helpers.mjs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const ID = '7d4c3b2a-1f0e-4d9c-8b7a-6f5e4d3c2b1a';

describe('cli', () => {
  let server;
  let reply;
  let env;
  before(async () => {
    server = await startServer((request, n) => reply(request, n));
    env = { DATAFOR_API_KEY: API_KEY, DATAFOR_BASE_URL: server.url };
  });
  after(() => server.close());
  beforeEach(() => {
    server.requests.length = 0;
    reply = (request) => ({ status: 200, body: runResult(request.body?.script_name ?? 'x', { items: [1, 2] }) });
  });

  const lastParams = () => server.requests.at(-1).body.params;

  test('--version prints the package version', async () => {
    const { code, stdout } = await runCli(['--version']);
    assert.equal(code, 0);
    assert.equal(stdout.trim(), pkg.version);
  });

  test('--help works for the CLI, each command and each script', async () => {
    for (const [args, expected] of [
      [['--help'], /datafor run <script>/],
      [['help'], /datafor run <script>/],
      [['run', '--help'], /--params <json>/],
      [['runs', '--help'], /--wait/],
      [['scripts', '--help'], /--json/],
      [['run', 'google_serp', '--help'], /Cost: 5 credits per results page[\s\S]*--query <string>/],
      [['run', 'amazon_search', '-h'], /--\[no-\]include-offers/],
    ]) {
      const { code, stdout } = await runCli(args, { DATAFOR_API_KEY: undefined });
      assert.equal(code, 0, args.join(' '));
      assert.match(stdout, expected, args.join(' '));
    }
    assert.equal(server.requests.length, 0);
  });

  test('run coerces flags with the schema types and prints the JSON response', async () => {
    const { code, stdout, stderr } = await runCli(
      ['run', 'amazon_search', '--query', 'standing desk', '--country', 'de', '--pages', '2', '--no-include-offers'],
      env,
    );
    assert.equal(code, 0, stderr);
    assert.deepEqual(lastParams(), { query: 'standing desk', country: 'de', pages: 2, include_offers: false });
    assert.equal(server.requests[0].headers['x-api-key'], API_KEY);
    assert.match(server.requests[0].headers['user-agent'], /^datafor-node\//);
    const printed = JSON.parse(stdout);
    assert.equal(printed.script_name, 'amazon_search');
    assert.deepEqual(printed.result, { items: [1, 2] });
  });

  test('--kebab-case and --snake_case both map to params; booleans take =value or a word', async () => {
    const { code, stderr } = await runCli(
      ['run', 'shopify_products', '--store', 'kigili.com', '--new_arrivals', '--include-description=true', '--page=3', '--pages', '1'],
      env,
    );
    assert.equal(code, 0, stderr);
    assert.deepEqual(lastParams(), { store: 'kigili.com', new_arrivals: true, include_description: true, page: 3, pages: 1 });

    await runCli(['run', 'amazon_search', '--query', 'x', '--include_offers', 'false'], env);
    assert.deepEqual(lastParams(), { query: 'x', include_offers: false });
  });

  test('comma-list params take repeated flags or commas', async () => {
    const { code, stderr } = await runCli(
      ['run', 'url_scraper', '--url', 'https://example.com', '--formats', 'markdown', '--formats', 'links,images'],
      env,
    );
    assert.equal(code, 0, stderr);
    assert.deepEqual(lastParams(), { url: 'https://example.com', formats: 'markdown,links,images' });
  });

  test('--params JSON is merged and flags override it', async () => {
    const { code, stderr } = await runCli(['run', 'google_serp', '--params', '{"query":"a","pages":2}', '--query', 'b'], env);
    assert.equal(code, 0, stderr);
    assert.deepEqual(lastParams(), { query: 'b', pages: 2 });
  });

  test('--raw prints only the result', async () => {
    const { code, stdout } = await runCli(['run', 'google_serp', '--query', 'x', '--raw'], env);
    assert.equal(code, 0);
    assert.deepEqual(JSON.parse(stdout), { items: [1, 2] });
  });

  test('--async prints the accepted run; with --raw only the correlation id', async () => {
    reply = () => ({ status: 202, body: { correlation_id: ID, status: 'pending', balance_after: 10 } });
    const full = await runCli(['run', 'google_serp', '--query', 'x', '--async'], env);
    assert.equal(full.code, 0);
    assert.equal(JSON.parse(full.stdout).correlation_id, ID);
    assert.equal(server.requests[0].body.async, true);

    const raw = await runCli(['run', 'google_serp', '--async', '--raw', '--query', 'x'], env);
    assert.equal(raw.stdout.trim(), ID);
  });

  test('--api-key overrides DATAFOR_API_KEY', async () => {
    await runCli(['run', 'google_serp', '--query', 'x', '--api-key', 'sk_flag'], env);
    assert.equal(server.requests[0].headers['x-api-key'], 'sk_flag');
    await runCli(['--api-key=sk_front', 'run', 'google_serp', '--query', 'x'], env);
    assert.equal(server.requests[1].headers['x-api-key'], 'sk_front');
  });

  test('usage errors exit 2 with one line on stderr and send nothing', async () => {
    const cases = [
      [['run', 'google_serp', '--query', 'x', '--nope', '1'], /unknown parameter --nope/],
      [['run', 'google_serp', '--query', 'x', '--pages', 'two'], /--pages must be a whole number/],
      [['run', 'google_serp', '--query', 'x', '--pages', '9'], /--pages must be between 1 and 3/],
      [['run', 'amazon_search', '--query', 'x', '--country', 'xx'], /--country must be one of: us, gb/],
      [['run', 'google_serp', '--country', 'de'], /google_serp needs --query/],
      [['run', 'google_serp', '--query', 'x', '--query', 'y'], /--query was given more than once/],
      [['run', 'google_serp', '--params', '[1]'], /--params must be a JSON object/],
      [['run', 'google_serp', '--query'], /--query needs a value/],
      [['run'], /missing script name/],
      [['run', '--query', 'x', 'google_serp'], /put the script name before --query/],
      [['runs'], /missing correlation id/],
      [['frobnicate'], /unknown command "frobnicate"/],
      [['--frob'], /unknown option --frob/],
    ];
    for (const [args, expected] of cases) {
      const { code, stdout, stderr } = await runCli(args, env);
      assert.equal(code, 2, `${args.join(' ')}: ${stderr}`);
      assert.match(stderr, expected, args.join(' '));
      assert.equal(stderr.trim().split('\n').length, 1, `one line for: ${args.join(' ')}`);
      assert.equal(stdout, '');
    }
    assert.equal(server.requests.length, 0);
  });

  test('a missing API key is a usage error', async () => {
    const { code, stderr } = await runCli(['run', 'google_serp', '--query', 'x'], { DATAFOR_API_KEY: undefined });
    assert.equal(code, 2);
    assert.match(stderr, /DATAFOR_API_KEY.*https:\/\/app\.datafor\.dev\/api-keys/);
  });

  test('API errors exit 1 with one readable line that includes the correlation id', async () => {
    reply = () => ({
      status: 402,
      body: { error: 'payment_required', message: 'Insufficient balance', correlation_id: ID, balance: 2, cost_per_run: 5 },
    });
    const { code, stdout, stderr } = await runCli(['run', 'google_serp', '--query', 'x'], env);
    assert.equal(code, 1);
    assert.equal(stdout, '');
    const lines = stderr.trim().split('\n');
    assert.equal(lines.length, 1);
    assert.match(lines[0], /InsufficientCreditsError \(HTTP 402 payment_required\): Insufficient balance/);
    assert.match(lines[0], /balance 2 credits, this run needs 5/);
    assert.ok(lines[0].includes(`correlation_id ${ID}`));
  });

  test('a network error exits 1', async () => {
    const closed = await startServer();
    await closed.close();
    const { code, stderr } = await runCli(['run', 'google_serp', '--query', 'x'], { ...env, DATAFOR_BASE_URL: closed.url });
    assert.equal(code, 1);
    assert.match(stderr, /APIConnectionError/);
  });

  test('runs <id> prints the run; --wait polls until it completes', async () => {
    const statuses = ['running', 'running', 'completed'];
    reply = (_, n) => ({
      status: 200,
      body: { correlation_id: ID, status: statuses[Math.min(n, 3) - 1], ...(n >= 3 ? { result: { done: true } } : {}) },
    });
    const once = await runCli(['runs', ID], env);
    assert.equal(once.code, 0);
    assert.equal(JSON.parse(once.stdout).status, 'running');
    assert.equal(server.requests[0].query.logs, 'false');

    const waited = await runCli(['runs', ID, '--wait', '--poll-interval', '20', '--raw'], env);
    assert.equal(waited.code, 0, waited.stderr);
    assert.deepEqual(JSON.parse(waited.stdout), { done: true });
  });

  test('runs --wait on a failed run exits 1 with the error message', async () => {
    reply = () => ({ status: 200, body: { correlation_id: ID, status: 'failed', error_message: 'Target site blocked' } });
    const { code, stderr } = await runCli(['runs', ID, '--wait', '--poll-interval', '20'], env);
    assert.equal(code, 1);
    assert.match(stderr, /RunFailedError: run failed: Target site blocked/);
    assert.ok(stderr.includes(ID));
  });

  test('scripts lists the live scripts with costs, or the bundled list without a key', async () => {
    reply = () => ({
      status: 200,
      body: {
        items: [
          {
            name: 'google_serp',
            description: 'Google search results as JSON.',
            credits_per_request: 5,
            cost_per_run: 5,
            billing: '5 credits per results page (1–3 pages per run).',
            params: [],
          },
        ],
      },
    });
    const live = await runCli(['scripts'], env);
    assert.equal(live.code, 0);
    assert.match(live.stdout, /google_serp\n {2}Google search results as JSON\.\n {2}Cost: 5 credits per results page \(1–3 pages per run\)\. A default run costs up to 5 credits\./);

    const json = await runCli(['scripts', '--json'], env);
    assert.equal(JSON.parse(json.stdout)[0].cost_per_run, 5);

    const offline = await runCli(['scripts'], { DATAFOR_API_KEY: undefined });
    assert.equal(offline.code, 0);
    assert.match(offline.stdout, /url_scraper/);
    assert.match(offline.stdout, /A default run costs up to 9 credits/);
    assert.match(offline.stderr, /No API key/);
  });

  test('a script newer than this version is looked up and its flags coerced', async () => {
    reply = (request) =>
      request.method === 'GET'
        ? {
            status: 200,
            body: {
              script: {
                name: 'brand_new_script',
                description: 'New.',
                credits_per_request: 1,
                cost_per_run: 1,
                billing: '1 credit per request.',
                params: [
                  { name: 'limit', type: 'integer', required: true, description: 'How many.', minimum: 1, maximum: 50 },
                  { name: 'deep', type: 'boolean', required: false, description: 'Go deep.' },
                ],
              },
            },
          }
        : { status: 200, body: runResult('brand_new_script') };
    const { code, stderr } = await runCli(['run', 'brand_new_script', '--limit', '5', '--deep'], env);
    assert.equal(code, 0, stderr);
    assert.equal(server.requests[0].path, '/v1/scripts/brand_new_script');
    assert.deepEqual(lastParams(), { limit: 5, deep: true });

    reply = () => ({ status: 404, body: { error: 'not_found', message: 'Script not found: nope' } });
    const missing = await runCli(['run', 'nope', '--x', '1'], env);
    assert.equal(missing.code, 1);
    assert.match(missing.stderr, /NotFoundError \(HTTP 404 not_found\): Script not found: nope/);
  });
});
