import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { commands } from '../bin/commands.mjs';

const cli = fileURLToPath(new URL('../bin/emayler.mjs', import.meta.url));
const address = 'hello@example.test';
const archive = 'application/gzip';
const profile = 'application/x-apple-aspen-config';

const cases = [
  ['whoami', 'GET', '/v1/me'],
  ['domain list', 'GET', '/v1/domains'],
  ['domain get', 'GET', '/v1/domains/dom_test', ['dom_test']],
  ['domain add', 'POST', '/v1/domains', ['example.test'], { name: 'example.test' }],
  ['domain claim', 'POST', '/v1/domains/platform', ['Studio.emayler.email'], { name: 'studio' }],
  ['domain dns', 'GET', '/v1/domains/dom_test/dns', ['dom_test']],
  ['domain provider', 'GET', '/v1/domains/dom_test/dns/provider', ['dom_test']],
  ['domain check', 'POST', '/v1/domains/dom_test/dns/check', ['dom_test'], {}],
  ['domain connect-status', 'GET', '/v1/domains/dom_test/domain-connect', ['dom_test']],
  ['domain connect', 'POST', '/v1/domains/dom_test/domain-connect/start', ['dom_test'], { return_to: 'dashboard' }],
  ['domain dns-preview', 'POST', '/v1/domains/dom_test/dns/preview', ['dom_test'], {}],
  ['domain dns-apply', 'POST', '/v1/domains/dom_test/dns/apply', ['dom_test', '--confirm'], { confirmed: true }],
  ['domain dns-apply', 'POST', '/v1/domains/dom_test/dns/apply', ['dom_test', '--confirm'], { confirmed: true, acknowledged_warnings: [] }, { acknowledged_warnings: [] }],
  ['domain delete', 'DELETE', '/v1/domains/dom_test?confirm=example.test', ['dom_test', '--confirm', 'example.test']],
  ['mailbox list', 'GET', '/v1/mailboxes'],
  ['mailbox get', 'GET', '/v1/mailboxes/mbx_test', ['mbx_test']],
  ['mailbox create', 'POST', '/v1/mailboxes', [address, '--name', 'Hello', '--assignee', address], { address, display_name: 'Hello', assignee_email: address }],
  ['mailbox bulk-create', 'POST', '/v1/mailboxes/bulk', [], { domain_id: 'dom_test', local_parts: ['hello'] }, true],
  ['mailbox update', 'PATCH', '/v1/mailboxes/mbx_test', ['mbx_test'], { display_name: 'Hello' }, true],
  ['mailbox delete', 'DELETE', '/v1/mailboxes/mbx_test', ['mbx_test', '--confirm']],
  ['mailbox access', 'GET', '/v1/mailboxes/mbx_test/access', ['mbx_test']],
  ['mailbox assign', 'POST', '/v1/mailboxes/mbx_test/assign', ['mbx_test'], { assignee_email: address }, true],
  ['mailbox unassign', 'DELETE', '/v1/mailboxes/mbx_test/access/usr_test', ['mbx_test', 'usr_test', '--confirm']],
  ['mailbox login-status', 'GET', '/v1/mailboxes/mbx_test/login', ['mbx_test']],
  ['mailbox set-password', 'POST', '/v1/mailboxes/mbx_test/password', ['mbx_test'], { generate: true }, true],
  ['mailbox setup-check', 'GET', '/v1/mailboxes/mbx_test/setup-check', ['mbx_test']],
  ['alias list', 'GET', '/v1/mailboxes/mbx_test/aliases', ['mbx_test']],
  ['alias create', 'POST', '/v1/mailboxes/mbx_test/aliases', ['mbx_test', address], { address }],
  ['alias delete', 'DELETE', '/v1/mailboxes/mbx_test/aliases/als_test', ['mbx_test', 'als_test', '--confirm']],
  ['member list', 'GET', '/v1/users'],
  ['member invite', 'POST', '/v1/users', [], { email: address, role: 'member' }, true],
  ['member identities', 'GET', '/v1/users/usr_test/identities', ['usr_test']],
  ['member set-password', 'POST', '/v1/users/usr_test/set-password', ['usr_test'], { generate: true }, true],
  ['member remove', 'DELETE', '/v1/users/usr_test', ['usr_test', '--confirm']],
  ['key list', 'GET', '/v1/api_keys'],
  ['key create', 'POST', '/v1/api_keys', [], { name: 'Test', scopes: ['read'] }, true],
  ['key revoke', 'DELETE', '/v1/api_keys/key_test', ['key_test', '--confirm']],
  ['registrar list', 'GET', '/v1/registrar-tokens'],
  ['registrar add', 'POST', '/v1/registrar-tokens', [], { label: 'Test', provider: 'cloudflare', token: 'synthetic' }, true],
  ['registrar revoke', 'DELETE', '/v1/registrar-tokens/reg_test', ['reg_test', '--confirm']],
  ['settings get', 'GET', '/v1/settings'],
  ['settings capabilities', 'GET', '/v1/product-capabilities'],
  ['settings appearance', 'PATCH', '/v1/me', [], { appearance: { theme: 'dark', accent: 'blue' } }, true],
  ['settings rename', 'PATCH', '/v1/settings', ['Studio'], { name: 'Studio' }],
  ['stats', 'GET', '/v1/stats?tz=America%2FVancouver', ['--tz', 'America/Vancouver']],
  ['sending limits', 'GET', '/v1/sending-limits'],
  ['sending status', 'GET', '/v1/settings/sending-review'],
  ['sending pause-status', 'GET', '/v1/settings/sending/pause'],
  ['sending request', 'POST', '/v1/settings/sending-review', [], {
    purpose: 'Client correspondence', recipient_source: 'Existing clients', monthly_volume: 20, consent_confirmed: true,
  }, true],
  ['sending verify-website', 'POST', '/v1/settings/sending-review/website', [], {}],
  ['sending review-messages', 'GET', '/v1/settings/sending-review/messages'],
  ['sending appeal', 'POST', '/v1/settings/sending/review-request', [], { message: 'Request review' }, true],
  ['billing invoices', 'GET', '/v1/billing/invoices'],
  ['billing portal', 'POST', '/v1/billing/portal', [], {}],
  ['billing checkout', 'POST', '/v1/billing/checkout', ['solo', 'month'], { tier: 'solo', interval: 'month' }],
  ['billing trial', 'POST', '/v1/billing/trial', ['month'], { interval: 'month' }],
  ['billing acknowledge-trial-end', 'POST', '/v1/billing/trial/end-notice', [], {}],
  ['migration list', 'GET', '/v1/imports'],
  ['migration get', 'GET', '/v1/imports/imp_test', ['imp_test']],
  ['migration start', 'POST', '/v1/imports', [], { mailbox_id: 'mbx_test', imap_host: 'imap.example.test', imap_user: address, imap_pass: 'synthetic' }, true],
  ['account status', 'GET', '/v1/account/status'],
  ['account export', 'GET', '/v1/account/export?mailbox_id=mbx_test', ['--mailbox', 'mbx_test', '--output', '-'], undefined, false, archive],
  ['account delete', 'POST', '/v1/account/deletion', [address, '--confirm'], { confirmation: address, understand_irreversible: true }],
  ['account change-password', 'POST', '/v1/me/password', [], { password: 'synthetic' }, true],
  ['passkey list', 'GET', '/v1/auth/passkey/credentials'],
  ['passkey revoke', 'DELETE', '/v1/auth/passkey/credentials/pky_test', ['pky_test', '--confirm']],
  ['app-password list', 'GET', '/v1/me/app-passwords'],
  ['app-password create', 'POST', '/v1/me/app-passwords', [], { name: 'Test', mailbox_id: 'mbx_test' }, true],
  ['app-password revoke', 'DELETE', '/v1/me/app-passwords/apw_test', ['apw_test', '--confirm']],
  ['app-password revoke-all', 'POST', '/v1/me/app-passwords/revoke-all', ['--confirm'], { reason: 'signed_out_everywhere' }],
  ['app-password profile', 'GET', '/v1/me/mail-app-profile/mbx_test', ['mbx_test', '--output', '-'], undefined, false, profile],
  ['transactional status', 'GET', '/v1/transactional'],
  ['transactional enable-domain', 'POST', '/v1/transactional/domains/dom_test', ['dom_test'], {}],
  ['transactional key-create', 'POST', '/v1/transactional/keys', [], { name: 'Test', domain_id: 'dom_test', accepted_policy: true }, true],
  ['transactional key-revoke', 'DELETE', '/v1/transactional/keys/txk_test', ['txk_test', '--confirm']],
  ['onboarding status', 'GET', '/v1/onboarding'],
  ['onboarding update', 'PUT', '/v1/onboarding', [], { selected_plan: 'solo' }, true],
  ['mail list', 'GET', '/v1/threads?mailbox_id=mbx_test&limit=2', ['mbx_test', '--limit', '2']],
  ['mail list', 'GET', '/v1/threads?limit=2', ['--limit', '2']],
  ['mail search', 'GET', '/v1/search?q=invoice&mailbox_id=mbx_test&from=hello%40example.test', ['invoice', '--mailbox', 'mbx_test', '--from', address]],
  ['mail read', 'GET', '/v1/threads/thr_test?message_id=msg_test', ['thr_test', '--message', 'msg_test']],
  ['mail body', 'GET', '/v1/messages/msg_test/body', ['msg_test']],
  ['draft list', 'GET', '/v1/drafts'],
  ['draft save', 'PUT', /^\/v1\/drafts\/drf_[0-9a-f]{32}$/, ['--mailbox', 'mbx_test', '--to', address, '--subject', 'Test', '--body', 'Draft content'], { mailbox_id: 'mbx_test', to: address, subject: 'Test', text: 'Draft content' }],
  ['draft delete', 'DELETE', '/v1/drafts/drf_test', ['drf_test', '--confirm']],
];

let server;
let origin;
let received;

before(async () => {
  server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const data = Buffer.concat(chunks).toString();
    received = {
      url: request.url,
      method: request.method,
      headers: request.headers,
      body: data ? JSON.parse(data) : undefined,
    };
    const accept = request.headers.accept;
    if (request.method === 'DELETE') {
      response.writeHead(204).end();
    } else {
      response.writeHead(200, { 'Content-Type': accept });
      response.end(accept === 'application/json' ? '{"verified":true}' : 'download fixture');
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  origin = `http://127.0.0.1:${server.address().port}`;
});

after(() => new Promise((resolve) => server.close(resolve)));

function execute(args, input) {
  const child = spawn(process.execPath, [cli, ...args], {
    env: { ...process.env, EMAYLER_API_URL: origin, EMAYLER_ACCESS_TOKEN: 'synthetic-session', EMAYLER_API_KEY: '' },
    stdio: ['pipe', 'pipe', 'pipe'], timeout: 5000,
  });
  child.stdin.end(input);
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => resolve({ code, stdout, stderr }));
  });
}

test('each API-backed command has a fixture', () => {
  assert.deepEqual(new Set(cases.map(([name]) => name)), new Set(Object.keys(commands)));
});

for (const [name, method, path, args = [], body, jsonInput, download] of cases) {
  test(`${name}: ${method} ${path}`, async () => {
    received = undefined;
    const result = await execute(
      [...name.split(' '), ...args, ...(jsonInput ? ['--data', '-'] : [])],
      jsonInput ? JSON.stringify(jsonInput === true ? body : jsonInput) : undefined,
    );
    assert.equal(result.code, 0, result.stderr);
    assert.equal(received.method, method);
    if (path instanceof RegExp) assert.match(received.url, path);
    else assert.equal(received.url, path);
    assert.equal(received.headers.authorization, 'Bearer synthetic-session');
    assert.equal(received.headers.accept, download ?? 'application/json');
    assert.equal(Boolean(received.headers['idempotency-key']), method === 'POST');
    assert.deepEqual(received.body, body);
    assert.deepEqual(download ? result.stdout : JSON.parse(result.stdout), download
      ? 'download fixture'
      : method === 'DELETE' ? { ok: true } : { verified: true });
  });
}
