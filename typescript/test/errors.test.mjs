import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

import Datafor, {
  APIError,
  AuthenticationError,
  BadRequestError,
  DataforError,
  GatewayTimeoutError,
  InsufficientCreditsError,
  InternalServerError,
  NotFoundError,
  RateLimitError,
  SiteBlockedError,
} from '../dist/esm/index.js';
import { API_KEY, startServer } from './helpers.mjs';

const CORRELATION_ID = '9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d';

// Bodies as the API sends them (services/api/src/lib/run-script.ts and routes/v1.ts).
const CASES = [
  { status: 400, Class: BadRequestError, body: { error: 'bad_request', message: 'Unknown script_name: nope' } },
  { status: 401, Class: AuthenticationError, body: { error: 'unauthorized', message: 'Invalid API key' } },
  {
    status: 402,
    Class: InsufficientCreditsError,
    body: {
      error: 'payment_required',
      message: 'Insufficient balance',
      correlation_id: CORRELATION_ID,
      balance: 3,
      cost_per_run: 5,
    },
  },
  {
    status: 404,
    Class: NotFoundError,
    body: { error: 'not_found', message: 'Run not found', correlation_id: CORRELATION_ID },
  },
  { status: 429, Class: RateLimitError, body: { error: 'rate_limited', message: 'Slow down' } },
  {
    status: 500,
    Class: InternalServerError,
    body: {
      error: 'worker_error',
      message: 'Worker crashed',
      correlation_id: CORRELATION_ID,
      transaction_id: 'tx_9',
      refunded: true,
    },
  },
  {
    status: 502,
    Class: SiteBlockedError,
    body: {
      error: 'site_blocked',
      message: 'Target site blocked the request',
      correlation_id: CORRELATION_ID,
      transaction_id: 'tx_9',
      refunded: true,
    },
  },
  {
    status: 504,
    Class: GatewayTimeoutError,
    body: {
      error: 'gateway_timeout',
      message: 'Worker timed out',
      correlation_id: CORRELATION_ID,
      transaction_id: 'tx_9',
      refunded: true,
    },
  },
];

describe('errors', () => {
  let server;
  let reply;
  let client;
  before(async () => {
    server = await startServer(() => reply());
    client = new Datafor({ apiKey: API_KEY, baseURL: server.url, maxRetries: 0 });
  });
  after(() => server.close());

  for (const { status, Class, body } of CASES) {
    test(`${status} → ${Class.name}`, async () => {
      reply = () => ({ status, body, headers: status === 429 ? { 'retry-after': '7' } : {} });
      const error = await client.googleSerp({ query: 'x' }).then(
        () => assert.fail('expected an error'),
        (e) => e,
      );

      assert.ok(error instanceof Class, `got ${error.name}`);
      assert.ok(error instanceof APIError);
      assert.ok(error instanceof DataforError);
      assert.ok(error instanceof Error);
      assert.equal(error.name, Class.name);
      assert.equal(error.status, status);
      assert.equal(error.code, body.error);
      assert.equal(error.message, body.message);
      assert.equal(error.correlationId, body.correlation_id);
      assert.equal(error.transactionId, body.transaction_id);
      assert.equal(error.refunded, body.refunded === true);
      assert.deepEqual(error.body, body);
    });
  }

  test('402 carries balance and costPerRun', async () => {
    reply = () => CASES.find((c) => c.status === 402);
    const error = await client.googleSerp({ query: 'x' }).catch((e) => e);
    assert.equal(error.balance, 3);
    assert.equal(error.costPerRun, 5);
  });

  test('429 carries retryAfter in seconds', async () => {
    reply = () => ({ status: 429, body: { error: 'rate_limited', message: 'Slow down' }, headers: { 'retry-after': '7' } });
    const error = await client.googleSerp({ query: 'x' }).catch((e) => e);
    assert.ok(error instanceof RateLimitError);
    assert.equal(error.retryAfter, 7);
  });

  test('other statuses become a plain APIError; other 5xx an InternalServerError', async () => {
    reply = () => ({ status: 403, body: { error: 'forbidden', message: 'Admin access required' } });
    const forbidden = await client.get('/v1/admin').catch((e) => e);
    assert.equal(forbidden.constructor, APIError);
    assert.equal(forbidden.status, 403);
    assert.equal(forbidden.code, 'forbidden');

    reply = () => ({ status: 503, body: { error: 'unavailable', message: 'Down for maintenance' } });
    const unavailable = await client.get('/v1/scripts').catch((e) => e);
    assert.ok(unavailable instanceof InternalServerError);
  });

  test('a non-JSON error body still maps by status, with a readable message', async () => {
    reply = () => ({ status: 502, body: '<html>Bad Gateway</html>' });
    const error = await client.get('/v1/scripts').catch((e) => e);
    assert.ok(error instanceof SiteBlockedError);
    assert.match(error.message, /^HTTP 502/);
    assert.equal(error.body, '<html>Bad Gateway</html>');
    assert.equal(error.code, undefined);
    assert.equal(error.refunded, false);
  });

  test('invalid JSON in a success response is a DataforError', async () => {
    reply = () => ({ status: 200, body: 'not json' });
    const error = await client.get('/v1/scripts').catch((e) => e);
    assert.ok(error instanceof DataforError);
    assert.match(error.message, /invalid JSON/);
  });
});
