// Contract tests for the zero-dependency Emayler CLI.
//
// Every test spawns bin/emayler.mjs as a real child process against a local
// mock API. Nothing here reaches the network: EMAYLER_API_URL always points at
// 127.0.0.1 and the mock server records every request so tests can assert on
// the exact path, query, headers and body the CLI sent.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, beforeEach, test } from 'node:test';

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, '..', 'bin', 'emayler.mjs');
const REPO_ROOT = join(HERE, '..', '..', '..');

const DOMAIN = {
  id: 'dom_test',
  name: 'example.com',
  status: 'pending',
  dns_records: [],
};

const CONNECT = {
  url: 'https://dash.example.test/apply?state=abc123&sig=def456',
  provider: 'example',
  provider_display_name: 'Example DNS',
  expires_at: '2026-12-03T15:00:00.000Z',
};

const MAILBOX = {
  id: 'mbx_test',
  address: 'hi@example.com',
  display_name: 'Hello',
  folders: [],
};

const SEARCH = {
  results: [{ id: 'msg_test', subject: 'invoice', mailbox_id: 'mbx_test' }],
  next_cursor: null,
};

let server;
let baseUrl;
let requests = [];
let respond = defaultRespond;

function sendJson(res, status, value, headers = {}) {
  const payload = JSON.stringify(value);
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(payload),
    ...headers,
  });
  res.end(payload);
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function defaultRespond(req, res) {
  const key = `${req.method} ${req.path}`;
  if (key === 'POST /v1/domains') return sendJson(res, 201, DOMAIN);
  if (key === 'POST /v1/domains/dom_test/domain-connect/start') return sendJson(res, 200, CONNECT);
  if (key === 'POST /v1/mailboxes') return sendJson(res, 201, MAILBOX);
  if (key === 'GET /v1/search') return sendJson(res, 200, SEARCH);
  if (req.method === 'PUT' && /^\/v1\/drafts\/drf_[0-9A-Za-z]{10,40}$/.test(req.path)) {
    return sendJson(res, 200, {
      id: req.path.slice('/v1/drafts/'.length),
      ...(req.body ?? {}),
      updated_at: '2026-12-03T14:30:00.000Z',
    });
  }
  return sendJson(res, 404, {
    type: 'about:blank',
    title: 'Not found',
    status: 404,
    detail: `No mock route for ${key}.`,
    code: 'not_found',
  });
}

before(async () => {
  server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const rawBody = Buffer.concat(chunks).toString('utf8');
    const url = new URL(req.url, 'http://127.0.0.1');
    const record = {
      method: req.method,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      headers: req.headers,
      body: rawBody ? parseJson(rawBody) : undefined,
      rawBody,
    };
    requests.push(record);
    try {
      respond(record, res);
    } catch (error) {
      sendJson(res, 500, { title: 'Mock failure', detail: String(error) });
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server.closeAllConnections?.();
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  requests = [];
  respond = defaultRespond;
});

function runCli(args, env = {}) {
  const childEnv = {
    ...process.env,
    EMAYLER_API_URL: baseUrl,
    EMAYLER_API_KEY: undefined,
    EMAYLER_ACCESS_TOKEN: undefined,
    ...env,
  };
  for (const [name, value] of Object.entries(childEnv)) {
    if (value === undefined) delete childEnv[name];
  }

  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      cwd: REPO_ROOT,
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`emayler ${args.join(' ')} did not exit within 15 seconds.`));
    }, 15_000);
    child.on('error', reject);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, stdout, stderr });
    });
  });
}

function apiKeyEnv() {
  return { EMAYLER_API_KEY: 'emk_test' };
}

function sessionEnv() {
  return { EMAYLER_ACCESS_TOKEN: 'fake-session' };
}

test('when the binary is missing, report it instead of running', () => {
  assert.ok(existsSync(CLI), `CLI binary not found at ${CLI}`);
});

test('domain add sends POST /v1/domains with the domain name', async () => {
  const result = await runCli(['domain', 'add', 'example.com'], apiKeyEnv());

  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.equal(requests.length, 1);

  const [request] = requests;
  assert.equal(request.method, 'POST');
  assert.equal(request.path, '/v1/domains');
  assert.equal(request.headers.authorization, 'Bearer emk_test');
  assert.match(request.headers['content-type'], /^application\/json\b/);
  assert.equal(typeof request.headers['idempotency-key'], 'string');
  assert.ok(request.headers['idempotency-key'].length > 0, 'POST must carry an Idempotency-Key');
  assert.deepEqual(request.body, { name: 'example.com' });

  const output = JSON.parse(result.stdout);
  assert.equal(output.id, 'dom_test');
  assert.equal(output.name, 'example.com');
});

test('domain connect starts setup and prints the provider URL without following it', async () => {
  const result = await runCli(['domain', 'connect', 'dom_test'], apiKeyEnv());

  assert.equal(result.code, 0, result.stderr);
  assert.equal(requests.length, 1, 'the CLI must not fetch the provider URL it prints');

  const [request] = requests;
  assert.equal(request.method, 'POST');
  assert.equal(request.path, '/v1/domains/dom_test/domain-connect/start');
  assert.equal(request.headers.authorization, 'Bearer emk_test');
  // apps/api/src/domain-connect-api.ts accepts only "dashboard" or
  // "onboarding"; a path such as "/dashboard?tab=domains" is a 400. The
  // dashboard value already routes the browser to /dashboard/domains.
  assert.equal(
    request.body.return_to,
    'dashboard',
    'return_to must be one of the values the API allows: "dashboard" or "onboarding"',
  );

  const output = JSON.parse(result.stdout);
  assert.equal(output.url, CONNECT.url);
});

test('a redirect from the API is rejected, not followed', async () => {
  respond = (request, res) => {
    res.writeHead(302, { location: `${baseUrl}/v1/elsewhere` });
    res.end();
  };

  const result = await runCli(['domain', 'add', 'example.com'], apiKeyEnv());

  assert.equal(result.code, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /redirect/i);
  assert.equal(requests.length, 1, 'the CLI must not follow the redirect');
});

test('mailbox create sends address, display_name and an Idempotency-Key', async () => {
  const result = await runCli(
    ['mailbox', 'create', 'hi@example.com', '--name', 'Hello', '--idempotency-key', 'idem-test-1'],
    apiKeyEnv(),
  );

  assert.equal(result.code, 0, result.stderr);
  assert.equal(requests.length, 1);

  const [request] = requests;
  assert.equal(request.method, 'POST');
  assert.equal(request.path, '/v1/mailboxes');
  assert.equal(request.headers.authorization, 'Bearer emk_test');
  assert.equal(request.headers['idempotency-key'], 'idem-test-1');
  assert.deepEqual(request.body, {
    address: 'hi@example.com',
    display_name: 'Hello',
  });

  const output = JSON.parse(result.stdout);
  assert.equal(output.id, 'mbx_test');
  assert.equal(output.address, 'hi@example.com');
});

test('mail search queries GET /v1/search with q and mailbox_id', async () => {
  const result = await runCli(['mail', 'search', 'invoice', '--mailbox', 'mbx_test'], apiKeyEnv());

  assert.equal(result.code, 0, result.stderr);
  assert.equal(requests.length, 1);

  const [request] = requests;
  assert.equal(request.method, 'GET');
  assert.equal(request.path, '/v1/search');
  assert.equal(request.headers.authorization, 'Bearer emk_test');
  assert.equal(request.query.q, 'invoice');
  assert.equal(request.query.mailbox_id, 'mbx_test');
  assert.equal(request.rawBody, '');
  assert.equal(request.headers['idempotency-key'], undefined, 'GET must not carry an Idempotency-Key');

  const output = JSON.parse(result.stdout);
  assert.equal(output.results[0].id, 'msg_test');
});

test('draft save uses the user token and PUTs a drf_ draft', async () => {
  const result = await runCli(
    ['draft', 'save', '--mailbox', 'mbx_test', '--to', 'hello@example.test', '--subject', 'hi', '--body', 'hello'],
    sessionEnv(),
  );

  assert.equal(result.code, 0, result.stderr);
  assert.equal(requests.length, 1);

  const [request] = requests;
  assert.equal(request.method, 'PUT');
  assert.match(request.path, /^\/v1\/drafts\/drf_[0-9A-Za-z]{10,40}$/);
  assert.equal(request.headers.authorization, 'Bearer fake-session');
  assert.equal(request.headers['idempotency-key'], undefined, 'PUT must not carry an Idempotency-Key');
  assert.equal(request.body.mailbox_id, 'mbx_test');
  assert.equal(request.body.to, 'hello@example.test');
  assert.equal(request.body.subject, 'hi');
  assert.equal(request.body.text, 'hello');

  const output = JSON.parse(result.stdout);
  assert.equal(output.id, request.path.slice('/v1/drafts/'.length));
  assert.equal(output.subject, 'hi');
});

test('session commands refuse an API key instead of silently using it', async () => {
  const result = await runCli(
    ['draft', 'save', '--mailbox', 'mbx_test', '--to', 'hello@example.test', '--subject', 'hi', '--body', 'hello'],
    apiKeyEnv(),
  );

  assert.equal(result.code, 1);
  assert.match(result.stderr, /signed-in user token|EMAYLER_ACCESS_TOKEN/);
  assert.equal(requests.length, 0);
});

test('an API key placed in EMAYLER_ACCESS_TOKEN is rejected', async () => {
  const result = await runCli(['domain', 'add', 'example.com'], {
    EMAYLER_ACCESS_TOKEN: 'emk_test',
  });

  assert.equal(result.code, 1);
  assert.match(result.stderr, /EMAYLER_API_KEY/);
  assert.doesNotMatch(result.stderr, /emk_test/, 'the credential must not be echoed');
  assert.equal(requests.length, 0);
});

test('missing credentials fail before any request', async () => {
  const result = await runCli(['domain', 'add', 'example.com']);

  assert.equal(result.code, 1);
  assert.match(result.stderr, /EMAYLER_API_KEY or EMAYLER_ACCESS_TOKEN/);
  assert.equal(requests.length, 0);
});

test('plain HTTP is refused for a non-loopback API origin', async () => {
  const result = await runCli(['domain', 'add', 'example.com'], {
    ...apiKeyEnv(),
    EMAYLER_API_URL: 'http://api.example.test',
  });

  assert.equal(result.code, 1);
  assert.match(result.stderr, /HTTPS origin|local HTTP origin/i);
  assert.equal(requests.length, 0);
});

test('missing positional arguments fail with usage and no request', async () => {
  const result = await runCli(['domain', 'add'], apiKeyEnv());

  assert.equal(result.code, 1);
  assert.match(result.stderr, /Usage: emayler domain add/);
  assert.equal(requests.length, 0);
});

test('API problems go to stderr with status, code and detail', async () => {
  respond = (request, res) => sendJson(res, 400, {
    type: 'about:blank',
    title: 'Invalid domain name',
    status: 400,
    detail: 'example is not a domain.',
    code: 'invalid_domain',
  });

  const result = await runCli(['domain', 'add', 'example.com'], apiKeyEnv());

  assert.equal(result.code, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /400/);
  assert.match(result.stderr, /invalid_domain/);
  assert.match(result.stderr, /example is not a domain/);
});

test('mail send is not a command and sends no HTTP request', async () => {
  const result = await runCli(['mail', 'send', '--to', 'hello@example.test'], sessionEnv());

  assert.equal(result.code, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /unknown command/i);
  assert.equal(requests.length, 0);
});
