import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { after, before, beforeEach, describe, test } from 'node:test';

import Datafor, { Datafor as NamedDatafor, DataforError, VERSION } from '../dist/esm/index.js';
import { API_KEY, runResult, startServer } from './helpers.mjs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

describe('client', () => {
  let server;
  let reply;
  before(async () => {
    server = await startServer((request, n) => reply(request, n));
  });
  after(() => server.close());
  beforeEach(() => {
    server.requests.length = 0;
    reply = () => ({ status: 200, body: runResult('google_serp') });
  });

  test('VERSION matches package.json', () => {
    assert.equal(VERSION, pkg.version);
  });

  test('default and named exports are the same class', () => {
    assert.equal(Datafor, NamedDatafor);
  });

  test('sends the API key, User-Agent and JSON body', async () => {
    const client = new Datafor({ apiKey: API_KEY, baseURL: server.url });
    const run = await client.run('google_serp', { query: 'running shoes', country: 'de' });

    assert.equal(run.result.ok, true);
    const [request] = server.requests;
    assert.equal(request.method, 'POST');
    assert.equal(request.path, '/v1/run');
    assert.equal(request.headers['x-api-key'], API_KEY);
    assert.equal(request.headers['user-agent'], `datafor-node/${pkg.version}`);
    assert.equal(request.headers['content-type'], 'application/json');
    assert.equal(request.headers.accept, 'application/json');
    assert.deepEqual(request.body, { script_name: 'google_serp', params: { query: 'running shoes', country: 'de' } });
  });

  test('a missing key throws a clear DataforError at construction', () => {
    const saved = process.env.DATAFOR_API_KEY;
    delete process.env.DATAFOR_API_KEY;
    try {
      assert.throws(
        () => new Datafor(),
        (error) =>
          error instanceof DataforError &&
          error.message.includes('DATAFOR_API_KEY') &&
          error.message.includes('https://app.datafor.dev/api-keys'),
      );
      assert.throws(() => new Datafor({ apiKey: '  ' }), DataforError);
    } finally {
      if (saved !== undefined) process.env.DATAFOR_API_KEY = saved;
    }
  });

  test('reads DATAFOR_API_KEY and DATAFOR_BASE_URL; options win over the environment', async () => {
    const saved = { key: process.env.DATAFOR_API_KEY, url: process.env.DATAFOR_BASE_URL };
    process.env.DATAFOR_API_KEY = 'sk_from_env';
    process.env.DATAFOR_BASE_URL = `${server.url}/`;
    try {
      const fromEnv = new Datafor();
      assert.equal(fromEnv.baseURL, server.url);
      await fromEnv.get('/v1/scripts');
      assert.equal(server.requests.at(-1).headers['x-api-key'], 'sk_from_env');

      await new Datafor({ apiKey: 'sk_option' }).get('/v1/scripts');
      assert.equal(server.requests.at(-1).headers['x-api-key'], 'sk_option');
    } finally {
      for (const [name, value] of [
        ['DATAFOR_API_KEY', saved.key],
        ['DATAFOR_BASE_URL', saved.url],
      ]) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });

  test('defaults: api.datafor.dev, 5 minute timeout, 2 retries', () => {
    const saved = process.env.DATAFOR_BASE_URL;
    delete process.env.DATAFOR_BASE_URL;
    try {
      const client = new Datafor({ apiKey: API_KEY });
      assert.equal(client.baseURL, 'https://api.datafor.dev');
      assert.equal(client.timeout, 300_000);
      assert.equal(client.maxRetries, 2);
    } finally {
      if (saved !== undefined) process.env.DATAFOR_BASE_URL = saved;
    }
  });

  test('does not expose the API key on the instance', () => {
    const client = new Datafor({ apiKey: API_KEY, baseURL: server.url });
    assert.ok(!JSON.stringify(client).includes(API_KEY));
    assert.ok(!Object.values(client).includes(API_KEY));
  });

  test('scripts.list and scripts.retrieve unwrap the response', async () => {
    reply = (request) =>
      request.path === '/v1/scripts'
        ? { status: 200, body: { items: [{ name: 'google_serp', cost_per_run: 5 }] } }
        : { status: 200, body: { script: { name: 'google_serp', cost_per_run: 5 } } };
    const client = new Datafor({ apiKey: API_KEY, baseURL: server.url });

    assert.deepEqual(await client.scripts.list(), [{ name: 'google_serp', cost_per_run: 5 }]);
    assert.deepEqual(await client.scripts.retrieve('google_serp'), { name: 'google_serp', cost_per_run: 5 });
    assert.equal(server.requests[1].path, '/v1/scripts/google_serp');
    assert.equal(server.requests[1].method, 'GET');
  });

  test('get and post escape hatches send auth and parse JSON', async () => {
    reply = (request) => ({ status: 200, body: { echo: request.query, body: request.body ?? null } });
    const client = new Datafor({ apiKey: API_KEY, baseURL: server.url });

    const got = await client.get('/v1/anything', { query: { a: 1, b: true, skip: undefined } });
    assert.deepEqual(got.echo, { a: '1', b: 'true' });
    const posted = await client.post('/v1/run', { script_name: 'url_scraper', params: { url: 'https://example.com' } });
    assert.deepEqual(posted.body, { script_name: 'url_scraper', params: { url: 'https://example.com' } });
    for (const request of server.requests) assert.equal(request.headers['x-api-key'], API_KEY);

    await assert.rejects(client.get('v1/no-slash'), DataforError);
  });

  test('a base URL with a path prefix is kept', async () => {
    const client = new Datafor({ apiKey: API_KEY, baseURL: `${server.url}/proxy/` });
    await client.get('/v1/scripts');
    assert.equal(server.requests.at(-1).path, '/proxy/v1/scripts');
  });

  test('works with a custom fetch', async () => {
    const calls = [];
    const client = new Datafor({
      apiKey: API_KEY,
      baseURL: 'https://api.example.test',
      fetch: async (url, init) => {
        calls.push({ url, init });
        return new Response(JSON.stringify(runResult('url_scraper')), { status: 200 });
      },
    });
    const run = await client.urlScraper({ url: 'https://example.com' });
    assert.equal(run.script_name, 'url_scraper');
    assert.equal(calls[0].url, 'https://api.example.test/v1/run');
    assert.equal(calls[0].init.headers['x-api-key'], API_KEY);
  });

  test('rejects bad options', () => {
    assert.throws(() => new Datafor({ apiKey: API_KEY, timeout: 0 }), DataforError);
    assert.throws(() => new Datafor({ apiKey: API_KEY, maxRetries: -1 }), DataforError);
    assert.throws(() => new Datafor({ apiKey: API_KEY, baseURL: 'not a url' }), DataforError);
  });

  test('CommonJS build: require() gets the same API', () => {
    const require = createRequire(import.meta.url);
    const cjs = require('../dist/cjs/index.js');
    assert.equal(typeof cjs.Datafor, 'function');
    assert.equal(cjs.default, cjs.Datafor);
    assert.equal(cjs.VERSION, pkg.version);
    assert.equal(typeof cjs.InsufficientCreditsError, 'function');
    const client = new cjs.Datafor({ apiKey: API_KEY, baseURL: server.url });
    assert.equal(typeof client.googleSerp, 'function');
  });

  test('package exports resolve for import and require', async () => {
    const esm = await import('datafor-sdk');
    assert.equal(esm.default, esm.Datafor);
    const require = createRequire(import.meta.url);
    const cjs = require('datafor-sdk');
    assert.equal(typeof cjs.Datafor, 'function');
    assert.notEqual(cjs.Datafor, esm.Datafor, 'require() should load the CommonJS build');
  });
});
