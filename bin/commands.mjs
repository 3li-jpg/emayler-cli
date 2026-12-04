import { randomUUID } from 'node:crypto';

const str = 'string';
const bool = 'boolean';
const empty = () => ({});
const route = (template) => (...values) => {
  let index = 0;
  return template.replace(/:[a-z_]+/g, () => {
    const value = values[index++];
    if (!value || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error(`Invalid resource ID: ${value}`);
    return value;
  });
};

const get = (path, description, args, extra) => ({ path, description, args, ...extra });
const post = (path, description, args, body = empty, extra) => ({
  method: 'POST', path, description, args, body, ...extra,
});
const json = (method, path, description, args, extra) => ({
  method, path, description, args, json: true, ...extra,
});
const remove = (path, description, args, extra) => ({
  method: 'DELETE', path, description, args, confirm: true, ...extra,
});

export const commands = Object.assign(Object.create(null), {
  whoami: get('/v1/settings', 'Show the authenticated organisation or user'),
  'domain list': get('/v1/domains', 'List connected domains'),
  'domain get': get(route('/v1/domains/:domain'), 'Show a domain', '<domain-id>'),
  'domain add': post('/v1/domains', 'Add a domain you own', '<domain>', (_, [name]) => ({ name })),
  'domain claim': post('/v1/domains/platform', 'Claim an emayler.email subdomain', '<name>', (_, [name]) => ({
    name: name.trim().toLowerCase().replace(/\.emayler\.email$/, ''),
  })),
  'domain dns': get(route('/v1/domains/:domain/dns'), 'Show required DNS records and status', '<domain-id>'),
  'domain provider': get(route('/v1/domains/:domain/dns/provider'), 'Detect the DNS and mail providers', '<domain-id>'),
  'domain check': post(route('/v1/domains/:domain/dns/check'), 'Recheck DNS records', '<domain-id>'),
  'domain connect-status': get(route('/v1/domains/:domain/domain-connect'), 'Check support for automatic DNS setup', '<domain-id>'),
  'domain connect': post(route('/v1/domains/:domain/domain-connect/start'), 'Get the DNS provider approval URL', '<domain-id>', () => ({ return_to: 'dashboard' })),
  'domain dns-preview': json('POST', route('/v1/domains/:domain/dns/preview'), 'Preview DNS changes with a connected registrar', '<domain-id>', { optionalData: true }),
  'domain dns-apply': json('POST', route('/v1/domains/:domain/dns/apply'), 'Apply approved DNS changes', '<domain-id>', {
    confirm: true,
    optionalData: true,
    body: (_, __, ___, input) => ({ ...input, confirmed: true }),
  }),
  'domain delete': {
    method: 'DELETE', path: route('/v1/domains/:domain'), description: 'Remove a domain', args: '<domain-id>',
    options: { confirm: str }, query: (options) => {
      if (!options.confirm) throw new Error('Provide --confirm <domain-name> to remove a domain.');
      return { confirm: options.confirm };
    },
  },
  'mailbox list': get('/v1/mailboxes', 'List mailboxes'),
  'mailbox get': get(route('/v1/mailboxes/:mailbox'), 'Show a mailbox', '<mailbox-id>'),
  'mailbox create': post('/v1/mailboxes', 'Create a mailbox on a verified domain', '<address>', (options, [address]) => ({
    address, display_name: options.name, assignee_email: options.assignee,
  }), { options: { name: str, assignee: str } }),
  'mailbox bulk-create': json('POST', '/v1/mailboxes/bulk', 'Create multiple mailboxes', ''),
  'mailbox update': json('PATCH', route('/v1/mailboxes/:mailbox'), 'Update a mailbox', '<mailbox-id>'),
  'mailbox delete': remove(route('/v1/mailboxes/:mailbox'), 'Delete a mailbox', '<mailbox-id>'),
  'mailbox access': get(route('/v1/mailboxes/:mailbox/access'), 'List mailbox access grants', '<mailbox-id>'),
  'mailbox assign': json('POST', route('/v1/mailboxes/:mailbox/assign'), 'Assign or invite a mailbox user', '<mailbox-id>'),
  'mailbox unassign': remove(route('/v1/mailboxes/:mailbox/access/:user'), 'Remove a mailbox access grant', '<mailbox-id> <user-id>'),
  'mailbox login-status': get(route('/v1/mailboxes/:mailbox/login'), 'Check mailbox sign-in status', '<mailbox-id>'),
  'mailbox set-password': json('POST', route('/v1/mailboxes/:mailbox/password'), 'Set up mailbox sign-in', '<mailbox-id>'),
  'mailbox setup-check': get(route('/v1/mailboxes/:mailbox/setup-check'), 'Check whether a mailbox has received mail', '<mailbox-id>'),
  'alias list': get(route('/v1/mailboxes/:mailbox/aliases'), 'List mailbox aliases', '<mailbox-id>'),
  'alias create': post(route('/v1/mailboxes/:mailbox/aliases'), 'Add an alias to a mailbox', '<mailbox-id> <address>', (_, [, address]) => ({ address })),
  'alias delete': remove(route('/v1/mailboxes/:mailbox/aliases/:alias'), 'Remove a mailbox alias', '<mailbox-id> <alias-id>'),
  'member list': get('/v1/users', 'List organisation members'),
  'member invite': json('POST', '/v1/users', 'Invite a member', ''),
  'member identities': get(route('/v1/users/:user/identities'), 'List a member’s sender identities', '<user-id>'),
  'member set-password': json('POST', route('/v1/users/:user/set-password'), 'Set a member password', '<user-id>'),
  'member remove': remove(route('/v1/users/:user'), 'Remove a member', '<user-id>'),
  'key list': get('/v1/api_keys', 'List API keys'),
  'key create': json('POST', '/v1/api_keys', 'Create an API key', ''),
  'key revoke': remove(route('/v1/api_keys/:key'), 'Revoke an API key', '<key-id>'),
  'registrar list': get('/v1/registrar-tokens', 'List connected registrars'),
  'registrar add': json('POST', '/v1/registrar-tokens', 'Connect a supported registrar', ''),
  'registrar revoke': remove(route('/v1/registrar-tokens/:token'), 'Disconnect a registrar credential', '<token-id>'),
  'settings get': get('/v1/settings', 'Show organisation settings, limits, and usage'),
  'settings capabilities': get('/v1/product-capabilities', 'Show enabled product capabilities'),
  'settings appearance': json('PATCH', '/v1/me', 'Update your saved appearance', '', { session: true }),
  'settings rename': { method: 'PATCH', path: '/v1/settings', description: 'Rename the organisation', args: '<name>', body: (_, [name]) => ({ name }) },
  stats: get('/v1/stats', 'Show organisation email and usage statistics', '', {
    options: { tz: str }, query: (options) => ({ tz: options.tz }),
  }),
  'sending limits': get('/v1/sending-limits', 'Show sending limits'),
  'sending status': get('/v1/settings/sending-review', 'Check sending approval'),
  'sending pause-status': get('/v1/settings/sending/pause', 'Show any pause in sending access'),
  'sending request': json('POST', '/v1/settings/sending-review', 'Submit details for sending approval', '', { session: true }),
  'sending verify-website': json('POST', '/v1/settings/sending-review/website', 'Verify a website for sending approval', '', { session: true, optionalData: true }),
  'sending review-messages': get('/v1/settings/sending-review/messages', 'List sending review messages', '', { session: true }),
  'sending appeal': json('POST', '/v1/settings/sending/review-request', 'Request review of a sending pause', '', { session: true }),
  'billing invoices': get('/v1/billing/invoices', 'List invoices'),
  'billing portal': post('/v1/billing/portal', 'Get the billing portal URL'),
  'billing checkout': post('/v1/billing/checkout', 'Get a checkout URL for a plan', '<tier> <interval>', (_, [tier, interval]) => ({ tier, interval })),
  'billing trial': post('/v1/billing/trial', 'Start a trial if eligible', '<interval>', (_, [interval]) => ({ interval })),
  'billing acknowledge-trial-end': post('/v1/billing/trial/end-notice', 'Mark the trial end notice as read'),
  'migration list': get('/v1/imports', 'List mail imports'),
  'migration get': get(route('/v1/imports/:import'), 'Show mail import progress', '<import-id>'),
  'migration start': json('POST', '/v1/imports', 'Start an IMAP import', ''),
  'account status': get('/v1/account/status', 'Show account closure eligibility', '', { session: true }),
  'account export': get('/v1/account/export', 'Download mail as a .tar.gz archive', '', {
    session: true, download: 'application/gzip', options: { mailbox: str },
    query: ({ mailbox }) => ({ mailbox_id: mailbox }),
  }),
  'account delete': post('/v1/account/deletion', 'Request permanent account deletion', '<account-email>', (_, [email]) => ({
    confirmation: email, understand_irreversible: true,
  }), { session: true, confirm: true }),
  'account change-password': json('POST', '/v1/me/password', 'Change your sign-in password', '', { session: true }),
  'passkey list': get('/v1/auth/passkey/credentials', 'List registered passkeys', '', { session: true }),
  'passkey revoke': remove(route('/v1/auth/passkey/credentials/:passkey'), 'Revoke a registered passkey', '<credential-id>', { session: true }),
  'app-password list': get('/v1/me/app-passwords', 'List mail app passwords', '', { session: true }),
  'app-password create': json('POST', '/v1/me/app-passwords', 'Create a mail app password', '', { session: true }),
  'app-password revoke': remove(route('/v1/me/app-passwords/:password'), 'Revoke a mail app password', '<password-id>', { session: true }),
  'app-password revoke-all': post('/v1/me/app-passwords/revoke-all', 'Revoke all mail app passwords', '',
    () => ({ reason: 'signed_out_everywhere' }), { session: true, confirm: true }),
  'app-password profile': get(route('/v1/me/mail-app-profile/:mailbox'), 'Download an Apple Mail setup profile', '<mailbox-id>', {
    session: true, download: 'application/x-apple-aspen-config',
  }),
  'transactional status': get('/v1/transactional', 'Show transactional setup if enabled', '', { session: true }),
  'transactional enable-domain': post(route('/v1/transactional/domains/:domain'), 'Enable a domain for transactional access if eligible', '<domain-id>', empty, { session: true }),
  'transactional key-create': json('POST', '/v1/transactional/keys', 'Create a transactional API key if eligible', '', { session: true }),
  'transactional key-revoke': remove(route('/v1/transactional/keys/:key'), 'Revoke a transactional API key', '<key-id>', { session: true }),
  'onboarding status': get('/v1/onboarding', 'Show saved setup progress', '', { session: true }),
  'onboarding update': json('PUT', '/v1/onboarding', 'Update saved setup progress', '', { session: true }),
  'mail list': get('/v1/threads', 'List recent threads, optionally in one mailbox', '[mailbox-id]', {
    options: { cursor: str, limit: str, folder: str },
    query: (options, [mailbox]) => ({
      mailbox_id: mailbox, cursor: options.cursor, limit: options.limit, folder_id: options.folder,
    }),
  }),
  'mail search': get('/v1/search', 'Search messages', '[query]', {
    options: { mailbox: str, from: str, to: str, after: str, before: str, 'has-attachment': bool, cursor: str, limit: str },
    query: (options, [q]) => {
      if (!q && !['mailbox', 'from', 'to', 'after', 'before', 'has-attachment'].some((name) => options[name])) {
        throw new Error('Provide a search query or at least one filter.');
      }
      return {
        q, mailbox_id: options.mailbox, from: options.from, to: options.to,
        received_after: options.after, received_before: options.before,
        has_attachment: options['has-attachment'], cursor: options.cursor, limit: options.limit,
      };
    },
  }),
  'mail read': get(route('/v1/threads/:thread'), 'Read a thread and its message previews', '<thread-id>', {
    options: { message: str }, query: ({ message }) => ({ message_id: message }),
  }),
  'mail body': get(route('/v1/messages/:message/body'), 'Read the full body of a message', '<message-id>'),
  'draft list': get('/v1/drafts', 'List drafts in your web inbox', '', { session: true }),
  'draft save': {
    method: 'PUT', path: () => `/v1/drafts/drf_${randomUUID().replaceAll('-', '')}`,
    description: 'Save a draft to your web inbox', session: true,
    options: { mailbox: str, to: str, cc: str, bcc: str, subject: str, body: str, 'body-file': str, 'reply-to': str },
    body: async (options, _, readInput) => {
      if (!options.mailbox) throw new Error('Provide --mailbox <mailbox-id>.');
      if (options.body !== undefined && options['body-file'] !== undefined) {
        throw new Error('Choose either --body or --body-file.');
      }
      return {
        mailbox_id: options.mailbox, to: options.to, cc: options.cc, bcc: options.bcc,
        subject: options.subject, reply_to_message_id: options['reply-to'],
        text: options['body-file'] ? await readInput(options['body-file']) : options.body,
      };
    },
  },
  'draft delete': remove(route('/v1/drafts/:draft'), 'Delete a saved draft', '<draft-id>', { session: true }),
});
