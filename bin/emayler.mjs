#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { link, mkdtemp, readFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { parseArgs } from 'node:util';
import { commands } from './commands.mjs';
import { login, logout, savedAccessToken } from './oauth.mjs';

const print = (value) => process.stdout.write(JSON.stringify(value, null, 2) + '\n');

function showHelp(commandName) {
  if (commandName === 'login' || commandName === 'logout') {
    process.stdout.write(commandName === 'login'
      ? 'Usage: emayler login [--no-browser]\nSign in to Emayler in your browser.\n'
      : 'Usage: emayler logout\nClear this terminal’s saved sign-in.\n');
    return;
  }
  if (commandName && commands[commandName]) {
    const command = commands[commandName];
    const flags = Object.entries(command.options ?? {}).map(([name, type]) =>
      ` [--${name}${type === 'boolean' ? '' : ' <value>'}]`).join('');
    const common = (command.optionalData ? ' [--data <file|->]' : command.json ? ' --data <file|->' : '') +
      (command.confirm ? ' --confirm' : '') +
      (command.download ? ' --output <file|->' : '') +
      (command.method === 'POST' ? ' [--idempotency-key <key>]' : '');
    process.stdout.write(`Usage: emayler ${commandName}${command.args ? ' ' + command.args : ''}${flags}${common}\n${command.description}\n`);
    return;
  }
  const lines = Object.entries(commands)
    .filter(([name]) => !commandName || name.startsWith(commandName + ' '))
    .map(([name, command]) => `  ${name.padEnd(31)} ${command.description}`);
  if (commandName && !lines.length) throw new Error(`Unknown command: ${commandName}`);
  if (!commandName) {
    lines.unshift('  login                           Sign in to Emayler in your browser',
      '  logout                          Clear this terminal’s saved sign-in');
  }
  process.stdout.write(`Usage: emayler <command> [options]\n\n${lines.join('\n')}\n\nUse emayler <command> --help for options. Successful responses are JSON unless a download is requested.\n`);
}

async function readInput(file) {
  if (file !== '-') return readFile(file, 'utf8');
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

function origin() {
  const value = process.env.EMAYLER_API_URL || 'https://api.emayler.com';
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('EMAYLER_API_URL must be an API origin.');
  }
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('EMAYLER_API_URL must be an HTTPS origin or a local HTTP origin.');
  }
  return url;
}

async function saveDownload(body, output) {
  if (output === '-') return pipeline(body, process.stdout);
  const temporary = await mkdtemp(join(dirname(output), '.emayler-download-'));
  const file = join(temporary, 'download');
  try {
    await pipeline(body, createWriteStream(file, { mode: 0o600 }));
    await link(file, output);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

async function request(method, path, token, { query, body, idempotencyKey, download, output } = {}) {
  const url = new URL(path, origin());
  for (const [name, value] of Object.entries(query ?? {})) {
    if (value !== undefined) url.searchParams.set(name, String(value));
  }
  const headers = { Authorization: `Bearer ${token}`, Accept: download ?? 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (method === 'POST') headers['Idempotency-Key'] = idempotencyKey ?? randomUUID();

  let response;
  try {
    response = await fetch(url, {
      method, headers, redirect: 'error',
      ...(download ? {} : { signal: AbortSignal.timeout(30_000) }),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch (error) {
    const reason = error.name === 'TimeoutError' ? 'The request timed out.' : 'Could not reach the Emayler API or the request was redirected.';
    throw new Error(method === 'POST' ? `${reason} Retry with --idempotency-key ${headers['Idempotency-Key']}.` : reason);
  }
  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    const detail = problem?.detail || problem?.title;
    throw new Error(`Emayler API returned ${response.status}${problem?.code ? ` (${problem.code})` : ''}${detail ? `: ${detail}` : ''}`);
  }
  if (download) {
    if (!response.body) throw new Error('The API returned an empty download.');
    const type = response.headers.get('content-type')?.split(';', 1)[0];
    if (type !== download) throw new Error('The API returned an unexpected download type.');
    await saveDownload(response.body, output);
    return;
  }
  if (response.status === 204) return { ok: true };
  return response.json().catch(() => {
    throw new Error('The API response was not valid JSON.');
  });
}

async function main(argv) {
  if (!argv.length || argv[0] === '--help' || argv[0] === '-h') return showHelp();
  if (argv.length === 1 && argv[0] === '--version') {
    const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
    process.stdout.write(version + '\n');
    return;
  }
  if (argv[0] === 'help') return showHelp(argv.slice(1).join(' '));
  if (argv[0] === 'login' || argv[0] === 'logout') {
    const { values } = parseArgs({
      args: argv.slice(1),
      options: { help: { type: 'boolean', short: 'h' }, ...(argv[0] === 'login' ? { 'no-browser': { type: 'boolean' } } : {}) },
    });
    if (values.help) return showHelp(argv[0]);
    return print(argv[0] === 'login'
      ? await login(origin(), values['no-browser'], (token) => request('GET', '/v1/me', token))
      : await logout(origin()));
  }
  if (!commands[argv[0]] && (argv.length === 1 || argv[1] === '--help' || argv[1] === '-h')) {
    return showHelp(argv[0]);
  }

  const name = Object.hasOwn(commands, argv[0]) ? argv[0] : argv.slice(0, 2).join(' ');
  const command = commands[name];
  if (!command) throw new Error(`Unknown command: ${name}`);
  const method = command.method ?? 'GET';
  const options = Object.fromEntries(Object.entries(command.options ?? {}).map(([name, type]) => [name, { type }]));
  if (command.json) options.data = { type: 'string' };
  if (command.confirm) options.confirm = { type: 'boolean' };
  if (command.download) options.output = { type: 'string' };
  if (method === 'POST') options['idempotency-key'] = { type: 'string' };
  const { values, positionals } = parseArgs({
    args: argv.slice(name.includes(' ') ? 2 : 1),
    options: { ...options, help: { type: 'boolean', short: 'h' } },
    allowPositionals: true,
  });
  if (values.help) return showHelp(name);
  const expected = command.args?.split(' ') ?? [];
  if (positionals.length > expected.length ||
      positionals.length < expected.filter((argument) => argument.startsWith('<')).length) {
    throw new Error(`Usage: emayler ${name}${command.args ? ' ' + command.args : ''}`);
  }
  if (command.confirm && !values.confirm) throw new Error('Repeat with --confirm to confirm this action.');
  if (command.download && !values.output) throw new Error('Specify --output <file> or --output -.');

  const explicitToken = process.env.EMAYLER_ACCESS_TOKEN?.trim();
  const apiKey = process.env.EMAYLER_API_KEY?.trim();
  if (explicitToken?.startsWith('emk_')) throw new Error('Set API keys in EMAYLER_API_KEY.');
  const accessToken = explicitToken || ((!apiKey || command.session) ? await savedAccessToken(origin()) : undefined);
  if (command.session && !accessToken) throw new Error('This command requires a signed-in user. Run emayler login or set EMAYLER_ACCESS_TOKEN.');
  const token = accessToken || apiKey;
  if (!token) throw new Error('Run emayler login or set EMAYLER_API_KEY or EMAYLER_ACCESS_TOKEN.');

  let body;
  if (command.json) {
    if (!values.data && !command.optionalData) throw new Error('Provide a JSON object with --data <file> or --data -.');
    body = {};
    if (values.data) {
      try {
        body = JSON.parse(await readInput(values.data));
      } catch (error) {
        if (error instanceof SyntaxError) throw new Error('--data must contain valid JSON.');
        throw error;
      }
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('--data must contain a JSON object.');
  }

  const path = name === 'whoami' && accessToken ? '/v1/me'
    : typeof command.path === 'function' ? command.path(...positionals) : command.path;
  const result = await request(method, path, token, {
    query: command.query?.(values, positionals),
    body: command.body ? await command.body(values, positionals, readInput, body) : body,
    idempotencyKey: values['idempotency-key'],
    download: command.download,
    output: values.output,
  });
  if (!command.download) {
    print(name === 'whoami' && !accessToken
      ? { auth: 'api_key', organisation: { id: result.org_id, name: result.name, plan: result.plan } }
      : result);
  }
}

main(process.argv.slice(2)).catch((error) => {
  process.stderr.write(`emayler: ${error.message}\n`);
  process.exitCode = 1;
});
