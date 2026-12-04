import { execFile } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const callback = new URL('http://127.0.0.1:17321/oauth/callback');
const clientIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function sessionPath(api) {
  const config = process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
  const profile = createHash('sha256').update(api.origin).digest('hex').slice(0, 24);
  return join(config, 'emayler', `session-${profile}.json`);
}

async function readSession(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    if (error instanceof SyntaxError) throw new Error('The saved session is invalid. Run emayler login again.');
    throw error;
  }
}

async function writeSession(path, session) {
  const temporary = `${path}.${randomUUID()}`;
  try {
    await writeFile(temporary, JSON.stringify(session), { mode: 0o600, flag: 'wx' });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

// Only one process may rotate a profile's refresh token. Waiting processes
// re-read the saved session after that rotation.
async function withSessionLock(path, action) {
  await mkdir(dirname(path), { mode: 0o700, recursive: true });
  const lockPath = `${path}.lock`;
  const deadline = Date.now() + 12_000;
  let lock;
  while (!lock) {
    try {
      lock = await open(lockPath, 'wx', 0o600);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (Date.now() >= deadline) throw new Error('The login session is busy. Retry after the other Emayler command finishes.');
      await delay(100);
    }
  }
  try {
    return await action();
  } finally {
    await lock.close();
    await rm(lockPath, { force: true });
  }
}

function issuerUrl(issuer, api) {
  const url = new URL(issuer);
  const loopback = ['127.0.0.1', 'localhost', '[::1]'];
  const local = loopback.includes(api.hostname) && loopback.includes(url.hostname);
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
      url.username || url.password || url.search || url.hash || url.pathname !== '/auth/v1') {
    throw new Error('The Emayler server returned an invalid OAuth issuer.');
  }
  return url.href;
}

async function exchange(api, config, parameters) {
  const issuer = issuerUrl(config.issuer, api);
  if (!clientIdPattern.test(config.client_id)) throw new Error('The Emayler server returned an invalid OAuth client ID.');
  const response = await fetch(`${issuer}/oauth/token`, {
    method: 'POST',
    body: new URLSearchParams({ client_id: config.client_id, ...parameters }),
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (data?.error === 'invalid_grant') throw new Error('The OAuth session has expired or was revoked. Run emayler login again.');
    throw new Error(`OAuth token exchange failed (HTTP ${response.status}).`);
  }
  if (typeof data?.access_token !== 'string' || !data.access_token ||
      typeof data.refresh_token !== 'string' || !data.refresh_token ||
      !Number.isFinite(data.expires_in) || data.expires_in <= 0) {
    throw new Error('The OAuth server returned an incomplete session.');
  }
  return {
    issuer, client_id: config.client_id, access_token: data.access_token,
    refresh_token: data.refresh_token, expires_at: Date.now() + data.expires_in * 1000,
  };
}

function browserOpen(url) {
  const command = process.platform === 'darwin' ? 'open'
    : process.platform === 'win32' ? 'rundll32.exe' : 'xdg-open';
  const args = process.platform === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url];
  execFile(command, args, { timeout: 5000, windowsHide: true }, (error) => {
    if (error) process.stderr.write('Open the link above in your browser to continue.\n');
  });
}

async function waitForCode(authorize, state, noBrowser) {
  const outcome = Promise.withResolvers();
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const url = URL.parse(req.url ?? '/', callback.origin);
    if (!url || req.method !== 'GET' || req.headers.host !== callback.host ||
        url.origin !== callback.origin || url.pathname !== callback.pathname) {
      res.writeHead(404).end('No sign-in callback here.');
      return;
    }
    if (url.searchParams.getAll('state').length !== 1 || url.searchParams.get('state') !== state) {
      res.writeHead(400).end('That callback does not match the active sign-in.');
      return;
    }
    if (url.searchParams.has('error')) {
      res.writeHead(400).end('Emayler sign-in was cancelled or denied.');
      outcome.reject(new Error('Emayler sign-in was cancelled or denied.'));
      return;
    }
    const code = url.searchParams.get('code');
    if (!code || url.searchParams.getAll('code').length !== 1) {
      res.writeHead(400).end('Missing authorization code.');
      return;
    }
    res.end('Return to the terminal to finish signing in to Emayler.');
    outcome.resolve(code);
  });
  await new Promise((resolve, reject) => {
    server.once('error', (error) => reject(
      error.code === 'EADDRINUSE' ? new Error('Local port 17321 is in use. Close the other sign-in or application and try again.') : error,
    ));
    server.listen(Number(callback.port), callback.hostname, resolve);
  });
  const timer = setTimeout(() => outcome.reject(new Error('Sign-in timed out. Run emayler login again.')), 5 * 60_000);
  try {
    process.stderr.write(`Open this URL to sign in to Emayler:\n${authorize.href}\n`);
    if (!noBrowser) browserOpen(authorize.href);
    return await outcome.promise;
  } finally {
    clearTimeout(timer);
    server.close();
  }
}

export async function login(api, noBrowser, getUser) {
  const discovery = await fetch(new URL('/v1/cli/oauth', api), {
    redirect: 'error', signal: AbortSignal.timeout(10_000),
  });
  if (!discovery.ok) throw new Error(`CLI browser login is unavailable on this Emayler server (HTTP ${discovery.status}).`);
  const config = await discovery.json();
  const issuer = issuerUrl(config?.issuer, api);
  if (!clientIdPattern.test(config?.client_id)) throw new Error('The Emayler server returned an invalid OAuth client ID.');
  const state = randomBytes(32).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const authorize = new URL(`${issuer}/oauth/authorize`);
  authorize.search = new URLSearchParams({
    client_id: config.client_id, response_type: 'code', redirect_uri: callback.href, scope: 'email',
    state, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
  }).toString();
  const code = await waitForCode(authorize, state, noBrowser);
  const session = await exchange(api, config, {
    grant_type: 'authorization_code', code, redirect_uri: callback.href, code_verifier: verifier,
  });
  const user = await getUser(session.access_token);
  const path = sessionPath(api);
  await withSessionLock(path, () => writeSession(path, session));
  return user;
}

export async function savedAccessToken(api) {
  const path = sessionPath(api);
  const session = await readSession(path);
  if (!session) return undefined;
  if (session.expires_at > Date.now() + 30_000) return session.access_token;
  return withSessionLock(path, async () => {
    const current = await readSession(path);
    if (!current) return undefined;
    if (current.expires_at > Date.now() + 30_000) return current.access_token;
    const refreshed = await exchange(api, current, {
      grant_type: 'refresh_token', refresh_token: current.refresh_token,
    });
    await writeSession(path, refreshed);
    return refreshed.access_token;
  });
}

export async function logout(api) {
  const path = sessionPath(api);
  await withSessionLock(path, () => rm(path, { force: true }));
  return { ok: true };
}
