import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, afterEach, before, beforeEach, test } from 'node:test';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const cli = fileURLToPath(new URL('../bin/emayler.mjs', import.meta.url));
const clientId = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const redirect = 'http://127.0.0.1:17321/oauth/callback';
const user = { id: 'usr_test', email: 'owner@example.test', role: 'owner' };
let api;
let origin;
let config;
let requests;
let expiration;
let rejectGrant;
let rejectUser;

before(async () => {
  api = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const path = request.url;
    const form = Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString()));
    requests.push({ path, form, bearer: request.headers.authorization });
    const json = (status, body) => {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    if (path === '/v1/cli/oauth') return json(200, { issuer: origin + '/auth/v1', client_id: clientId });
    if (path === '/auth/v1/oauth/token') {
      if (form.grant_type === rejectGrant) return json(400, { error: 'invalid_grant' });
      const refresh = form.grant_type === 'refresh_token';
      return json(200, {
        access_token: refresh ? 'refreshed-access' : 'initial-access',
        refresh_token: refresh ? 'refreshed-refresh' : 'initial-refresh',
        expires_in: refresh ? 3600 : expiration,
      });
    }
    if (path === '/v1/me') {
      if (rejectUser) return json(401, { code: 'invalid_token' });
      return json(200, user);
    }
    return json(404, {});
  });
  await new Promise((resolve, reject) => {
    api.once('error', reject);
    api.listen(0, '127.0.0.1', resolve);
  });
  origin = 'http://127.0.0.1:' + api.address().port;
});

after(() => new Promise((resolve) => api.close(resolve)));

beforeEach(async () => {
  config = await mkdtemp(join(tmpdir(), 'emayler-oauth-test-'));
  requests = [];
  expiration = 3600;
  rejectGrant = undefined;
  rejectUser = false;
});

afterEach(() => rm(config, { recursive: true, force: true }));

function environment() {
  return { ...process.env, EMAYLER_API_URL: origin, XDG_CONFIG_HOME: config, EMAYLER_API_KEY: '', EMAYLER_ACCESS_TOKEN: '' };
}

function run(...args) {
  return exec(process.execPath, [cli, ...args], { env: environment(), timeout: 5000 });
}

async function approve(url, extra = {}) {
  const query = new URLSearchParams({ code: 'authorization-code', state: url.searchParams.get('state'), ...extra });
  return fetch(redirect + '?' + query, { signal: AbortSignal.timeout(3000) });
}

async function login(onAuthorize = approve) {
  const child = spawn(process.execPath, [cli, 'login', '--no-browser'], {
    env: environment(), stdio: ['ignore', 'pipe', 'pipe'], timeout: 5000,
  });
  const authorize = Promise.withResolvers();
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (data) => { stdout += data; });
  child.stderr.on('data', (data) => {
    stderr += data;
    const url = stderr.match(/^(https?:\/\/[^\n]+)\n/m)?.[1];
    if (url) authorize.resolve(new URL(url));
  });
  const completion = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => {
      authorize.reject(new Error(stderr || 'CLI exited before authorization.'));
      resolve({ code, stdout, stderr });
    });
  });
  try {
    const url = await authorize.promise;
    await onAuthorize(url);
    return await completion;
  } finally {
    child.kill();
  }
}

test('login validates callback state, uses PKCE, and saves the authenticated user session', async () => {
  let challenge;
  const result = await login(async (url) => {
    assert.equal(url.origin, origin);
    assert.equal(url.pathname, '/auth/v1/oauth/authorize');
    assert.equal(url.searchParams.get('client_id'), clientId);
    assert.equal(url.searchParams.get('redirect_uri'), redirect);
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    challenge = url.searchParams.get('code_challenge');
    assert.equal((await approve(url, { state: 'wrong' })).status, 400);
    assert.equal((await approve(url)).status, 200);
  });
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), user);
  assert.deepEqual(requests.map(({ path }) => path), ['/v1/cli/oauth', '/auth/v1/oauth/token', '/v1/me']);
  const { code_verifier: verifier, ...form } = requests[1].form;
  assert.equal(createHash('sha256').update(verifier).digest('base64url'), challenge);
  assert.deepEqual(form, { client_id: clientId, grant_type: 'authorization_code', code: 'authorization-code', redirect_uri: redirect });
  const [file] = await readdir(join(config, 'emayler'));
  assert.equal((await stat(join(config, 'emayler', file))).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse((await run('whoami')).stdout), user);
  assert.equal(requests.at(-1).bearer, 'Bearer initial-access');
});

test('provider denial fails without exchanging a token', async () => {
  const result = await login((url) => approve(url, { error: 'access_denied' }));
  assert.equal(result.code, 1);
  assert.match(result.stderr, /cancelled or denied/);
  assert.deepEqual(requests.map(({ path }) => path), ['/v1/cli/oauth']);
});

test('login saves credentials only after the API accepts the new token', async () => {
  rejectUser = true;
  const result = await login();
  assert.equal(result.code, 1);
  assert.match(result.stderr, /401/);
  await assert.rejects(run('whoami'), /Run emayler login/);
});

test('concurrent commands refresh a session once and logout clears it', async () => {
  expiration = 25;
  assert.equal((await login()).code, 0);
  await Promise.all([run('whoami'), run('whoami')]);
  const rotations = requests.filter(({ form }) => form.grant_type === 'refresh_token');
  assert.equal(rotations.length, 1);
  assert.equal(rotations[0].form.refresh_token, 'initial-refresh');
  assert.deepEqual(requests.filter(({ path }) => path === '/v1/me').map(({ bearer }) => bearer), [
    'Bearer initial-access', 'Bearer refreshed-access', 'Bearer refreshed-access',
  ]);
  await run('logout');
  await assert.rejects(run('whoami'), /Run emayler login/);
});

test('rejected refresh asks the user to sign in again', async () => {
  expiration = 25;
  assert.equal((await login()).code, 0);
  rejectGrant = 'refresh_token';
  await assert.rejects(run('whoami'), /revoked.*Run emayler login/);
  assert.equal(requests.at(-1).form.grant_type, 'refresh_token');
});
