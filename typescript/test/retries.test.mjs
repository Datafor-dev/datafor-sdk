import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';

import Datafor, {
  APIConnectionError,
  APITimeoutError,
  APIUserAbortError,
  GatewayTimeoutError,
  InternalServerError,
  RateLimitError,
} from '../dist/esm/index.js';
import { API_KEY, runResult, sleep, startServer } from './helpers.mjs';

const OK = { status: 200, body: runResult('google_serp') };
const now = { 'retry-after': '0' };
const refundedError = (status, error) => ({
  status,
  headers: now,
  body: { error, message: 'failed', correlation_id: 'c1', transaction_id: 't1', refunded: true },
});

describe('retries', () => {
  let server;
  let reply;
  let client;
  before(async () => {
    server = await startServer((request, n) => reply(request, n));
    client = new Datafor({ apiKey: API_KEY, baseURL: server.url });
  });
  after(() => server.close());
  beforeEach(() => {
    server.requests.length = 0;
  });

  test('retries 429 and honours Retry-After in seconds', async () => {
    reply = (_, n) => (n === 1 ? { status: 429, body: { error: 'rate_limited' }, headers: { 'retry-after': '1' } } : OK);
    const started = Date.now();
    const run = await client.googleSerp({ query: 'x' });
    assert.equal(run.script_name, 'google_serp');
    assert.equal(server.requests.length, 2);
    assert.ok(Date.now() - started >= 950, `waited only ${Date.now() - started} ms`);
  });

  test('honours Retry-After as an HTTP date', async () => {
    const at = new Date(Date.now() + 2000).toUTCString(); // whole seconds: 1-2 s from now
    reply = (_, n) => (n === 1 ? { status: 429, body: {}, headers: { 'retry-after': at } } : OK);
    const started = Date.now();
    await client.googleSerp({ query: 'x' });
    assert.equal(server.requests.length, 2);
    assert.ok(Date.now() - started >= 900, `waited only ${Date.now() - started} ms`);
  });

  test('gives up after maxRetries (default 2, so 3 requests)', async () => {
    reply = () => ({ status: 429, body: { error: 'rate_limited', message: 'Slow down' }, headers: now });
    await assert.rejects(client.googleSerp({ query: 'x' }), RateLimitError);
    assert.equal(server.requests.length, 3);
  });

  test('does not wait out a Retry-After over 60 s: throws with retryAfter', async () => {
    reply = () => ({ status: 429, body: { error: 'rate_limited' }, headers: { 'retry-after': '120' } });
    const error = await client.googleSerp({ query: 'x' }).catch((e) => e);
    assert.ok(error instanceof RateLimitError);
    assert.equal(error.retryAfter, 120);
    assert.equal(server.requests.length, 1);
  });

  test('per-call maxRetries overrides the client setting', async () => {
    reply = () => ({ status: 429, body: {}, headers: now });
    await assert.rejects(client.googleSerp({ query: 'x' }, { maxRetries: 0 }), RateLimitError);
    assert.equal(server.requests.length, 1);
    const noRetries = new Datafor({ apiKey: API_KEY, baseURL: server.url, maxRetries: 0 });
    server.requests.length = 0;
    await assert.rejects(noRetries.get('/v1/scripts'), RateLimitError);
    assert.equal(server.requests.length, 1);
  });

  test('POST /v1/run is retried on 5xx when the body says refunded: true', async () => {
    reply = (_, n) =>
      n === 1 ? refundedError(500, 'worker_error') : n === 2 ? refundedError(502, 'site_blocked') : OK;
    const run = await client.googleSerp({ query: 'x' });
    assert.equal(run.cost, 5);
    assert.equal(server.requests.length, 3);
    for (const request of server.requests) assert.equal(request.body.script_name, 'google_serp');
  });

  test('POST /v1/run is retried on a refunded 504 with backoff when there is no Retry-After', async () => {
    reply = (_, n) =>
      n === 1
        ? { status: 504, body: { error: 'gateway_timeout', message: 'Worker timed out', refunded: true } }
        : OK;
    const started = Date.now();
    await client.googleSerp({ query: 'x' });
    assert.equal(server.requests.length, 2);
    assert.ok(Date.now() - started >= 300, 'expected a backoff of about 0.5 s');
  });

  test('POST /v1/run is not retried on 5xx without refunded: true', async () => {
    reply = () => ({ status: 500, body: { error: 'internal_error', message: 'Internal server error' }, headers: now });
    await assert.rejects(client.googleSerp({ query: 'x' }), InternalServerError);
    assert.equal(server.requests.length, 1);

    server.requests.length = 0;
    reply = () => ({ status: 504, body: '<html>Gateway Timeout</html>', headers: now });
    await assert.rejects(client.googleSerp({ query: 'x' }), GatewayTimeoutError);
    assert.equal(server.requests.length, 1);
  });

  test('POST is retried on 408 and 409', async () => {
    reply = (_, n) => (n === 1 ? { status: 408, body: {}, headers: now } : n === 2 ? { status: 409, body: {}, headers: now } : OK);
    await client.googleSerp({ query: 'x' });
    assert.equal(server.requests.length, 3);
  });

  test('GET is retried on any 5xx', async () => {
    reply = (_, n) => (n === 1 ? { status: 500, body: { error: 'internal_error' }, headers: now } : { status: 200, body: { items: [] } });
    assert.deepEqual(await client.scripts.list(), []);
    assert.equal(server.requests.length, 2);
  });

  test('POST /v1/run is never retried after a client-side timeout', async () => {
    reply = () => ({ ...OK, delay: 400 });
    const error = await client.googleSerp({ query: 'x' }, { timeout: 100 }).catch((e) => e);
    assert.ok(error instanceof APITimeoutError, `got ${error?.name}`);
    assert.ok(error instanceof APIConnectionError);
    await sleep(800); // a retry would have arrived by now
    assert.equal(server.requests.length, 1);
  });

  test('GET is retried after a client-side timeout', async () => {
    reply = () => ({ status: 200, body: { items: [] }, delay: 300 });
    const error = await client.scripts.list({ timeout: 100, maxRetries: 1 }).catch((e) => e);
    assert.ok(error instanceof APITimeoutError);
    assert.equal(server.requests.length, 2);
  });

  test('POST /v1/run is not retried when the connection drops after the request was sent', async () => {
    reply = () => ({ destroy: true });
    const error = await client.googleSerp({ query: 'x' }).catch((e) => e);
    assert.ok(error instanceof APIConnectionError, `got ${error?.name}`);
    assert.ok(!(error instanceof APITimeoutError));
    await sleep(800);
    assert.equal(server.requests.length, 1);
  });

  test('GET is retried when the connection drops', async () => {
    reply = (_, n) => (n === 1 ? { destroy: true } : { status: 200, body: { items: [] } });
    assert.deepEqual(await client.scripts.list(), []);
    assert.equal(server.requests.length, 2);
  });

  test('POST /v1/run is retried when the connection could not be made', async () => {
    let calls = 0;
    const flaky = new Datafor({
      apiKey: API_KEY,
      baseURL: server.url,
      fetch: (url, init) => {
        calls++;
        if (calls === 1) {
          const cause = Object.assign(new Error(`connect ECONNREFUSED ${url}`), { code: 'ECONNREFUSED' });
          return Promise.reject(new TypeError('fetch failed', { cause }));
        }
        return fetch(url, init);
      },
    });
    reply = () => OK;
    const run = await flaky.googleSerp({ query: 'x' });
    assert.equal(run.script_name, 'google_serp');
    assert.equal(calls, 2);
    assert.equal(server.requests.length, 1);
  });

  test('a refused connection is an APIConnectionError naming the cause', async () => {
    const closed = await startServer();
    const url = closed.url;
    await closed.close();
    const offline = new Datafor({ apiKey: API_KEY, baseURL: url, maxRetries: 0 });
    const error = await offline.googleSerp({ query: 'x' }).catch((e) => e);
    assert.ok(error instanceof APIConnectionError);
    assert.match(error.message, /ECONNREFUSED/);
  });

  test('an aborted call throws APIUserAbortError and is not retried', async () => {
    reply = () => ({ ...OK, delay: 300 });
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 50);
    await assert.rejects(client.scripts.list({ signal: controller.signal }), APIUserAbortError);
    await sleep(600);
    assert.equal(server.requests.length, 1);
  });

  test('aborting during the retry wait stops it', async () => {
    reply = () => ({ status: 429, body: {}, headers: { 'retry-after': '30' } });
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 100);
    const started = Date.now();
    await assert.rejects(client.scripts.list({ signal: controller.signal }), APIUserAbortError);
    assert.ok(Date.now() - started < 2000);
  });
});
