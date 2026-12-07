import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';

import Datafor, { APITimeoutError, APIUserAbortError, RunFailedError } from '../dist/esm/index.js';
import { API_KEY, startServer } from './helpers.mjs';

const ID = '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';

describe('async runs', () => {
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

  test('run with { async: true } sends async and returns the 202 body', async () => {
    reply = () => ({
      status: 202,
      body: { correlation_id: ID, transaction_id: 'tx', script_name: 'google_serp', cost: 5, status: 'pending', balance_after: 90 },
    });
    const job = await client.run('google_serp', { query: 'x' }, { async: true });
    assert.equal(job.correlation_id, ID);
    assert.equal(job.status, 'pending');
    assert.deepEqual(server.requests[0].body, { script_name: 'google_serp', params: { query: 'x' }, async: true });
  });

  test('typed methods accept { async: true } too; async: false is not sent', async () => {
    reply = () => ({ status: 202, body: { correlation_id: ID, status: 'pending', balance_after: 90 } });
    await client.urlScraper({ url: 'https://example.com' }, { async: true });
    assert.equal(server.requests[0].body.async, true);
    reply = () => ({ status: 200, body: { correlation_id: ID, result: {} } });
    await client.urlScraper({ url: 'https://example.com' }, { async: false });
    assert.equal('async' in server.requests[1].body, false);
  });

  test('runs.wait polls until completed; unknown statuses count as running', async () => {
    const statuses = ['pending', 'running', 'queued_somewhere_new', 'completed'];
    reply = (request, n) => ({
      status: 200,
      body: {
        correlation_id: ID,
        status: statuses[n - 1],
        script_name: 'google_serp',
        ...(statuses[n - 1] === 'completed' ? { result: { organic: [1, 2, 3] } } : {}),
      },
    });
    const done = await client.runs.wait(ID, { pollInterval: 20 });
    assert.equal(done.status, 'completed');
    assert.deepEqual(done.result, { organic: [1, 2, 3] });
    assert.equal(server.requests.length, 4);
    for (const request of server.requests) {
      assert.equal(request.method, 'GET');
      assert.equal(request.path, `/v1/runs/${ID}`);
      assert.equal(request.query.logs, 'false');
    }
  });

  test('runs.wait throws RunFailedError with the error message', async () => {
    reply = () => ({
      status: 200,
      body: { correlation_id: ID, status: 'failed', script_name: 'google_serp', error_message: 'Target site blocked' },
    });
    const error = await client.runs.wait(ID, { pollInterval: 20 }).catch((e) => e);
    assert.ok(error instanceof RunFailedError);
    assert.equal(error.errorMessage, 'Target site blocked');
    assert.equal(error.correlationId, ID);
    assert.equal(error.run.status, 'failed');
  });

  test('runs.wait throws APITimeoutError when the run takes too long', async () => {
    reply = () => ({ status: 200, body: { correlation_id: ID, status: 'running', script_name: 'google_serp' } });
    const started = Date.now();
    const error = await client.runs.wait(ID, { pollInterval: 30, timeout: 150 }).catch((e) => e);
    assert.ok(error instanceof APITimeoutError);
    assert.equal(error.correlationId, ID);
    assert.match(error.message, /running/);
    assert.ok(Date.now() - started < 1000);
    assert.ok(server.requests.length >= 3);
  });

  test('runs.wait stops when its signal aborts', async () => {
    reply = () => ({ status: 200, body: { correlation_id: ID, status: 'running' } });
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 80);
    await assert.rejects(client.runs.wait(ID, { pollInterval: 1000, signal: controller.signal }), APIUserAbortError);
  });

  test('runs.retrieve passes logs and since', async () => {
    reply = () => ({ status: 200, body: { correlation_id: ID, status: 'running', logs: [] } });
    await client.runs.retrieve(ID);
    assert.deepEqual(server.requests[0].query, {});
    await client.runs.retrieve(ID, { logs: false, since: new Date('2026-01-02T03:04:05.000Z') });
    assert.deepEqual(server.requests[1].query, { logs: 'false', since: '2026-01-02T03:04:05.000Z' });
  });
});
