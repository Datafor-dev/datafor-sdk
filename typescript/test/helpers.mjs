// A local fake of the datafor.dev API for tests. No network.
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const CLI = fileURLToPath(new URL('../dist/esm/cli.js', import.meta.url));
export const API_KEY = 'sk_test_123';

/**
 * Starts a server on 127.0.0.1. `handler(request, n)` gets the parsed request and
 * its 1-based number and returns { status, body, headers, delay, destroy }.
 */
export async function startServer(handler = () => ({ status: 200, body: {} })) {
  const requests = [];
  const server = createServer(async (req, res) => {
    let text = '';
    for await (const chunk of req) text += chunk;
    const url = new URL(req.url, 'http://localhost');
    const request = {
      method: req.method,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      headers: req.headers,
      body: text ? JSON.parse(text) : undefined,
    };
    requests.push(request);
    const reply = (await handler(request, requests.length)) ?? { status: 200, body: {} };
    if (reply.delay) await new Promise((resolve) => setTimeout(resolve, reply.delay));
    if (reply.destroy) {
      req.socket.destroy();
      return;
    }
    if (res.destroyed) return;
    const raw = typeof reply.body === 'string';
    res.writeHead(reply.status ?? 200, {
      'content-type': raw ? 'text/html' : 'application/json',
      ...reply.headers,
    });
    res.end(reply.body === undefined ? '' : raw ? reply.body : JSON.stringify(reply.body));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  };
}

/** A body like the API's 200 from POST /v1/run. */
export function runResult(scriptName, result = { ok: true }) {
  return {
    correlation_id: '0b6e7f6a-1c2d-4e5f-8a9b-0c1d2e3f4a5b',
    transaction_id: 'tx_1',
    script_name: scriptName,
    cost: 5,
    result,
    balance_after: 95,
  };
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs the built CLI; resolves to { code, stdout, stderr }. */
export function runCli(args, env = {}) {
  const fullEnv = { ...process.env, ...env };
  for (const [key, value] of Object.entries(env)) if (value === undefined) delete fullEnv[key];
  return new Promise((resolve) => {
    execFile(process.execPath, [CLI, ...args], { env: fullEnv, cwd: ROOT }, (error, stdout, stderr) => {
      resolve({ code: error ? error.code : 0, stdout, stderr });
    });
  });
}
