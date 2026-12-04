# Emayler CLI

Manage Emayler domains and mailboxes, inspect your organisation, and read mail from a terminal. The CLI can save a draft for review in the web inbox. Sending email happens in Emayler.

## Install

Use Node.js 22 or later.

```sh
npm install -g @emayler/cli
emayler --help
```

The [website guide](https://emayler.com/docs/cli) covers domain setup and mail commands. The [GitHub release](https://github.com/3li-jpg/emayler-cli/releases/tag/v0.1.0) also includes the installable tarball.

If you cloned the repository, you can also run this from the directory containing `package.json`:

```sh
npm install -g .
emayler --help
```

Sign in with the same account you use in the web app:

```sh
emayler login
emayler whoami
```

Approve the connection in your browser. The CLI saves your sign-in locally and refreshes it as needed. Use `emayler login --no-browser` to open the displayed URL yourself on the same machine. Use `emayler logout` to clear the terminal's saved sign-in. To revoke the OAuth grant, use **Connected apps** in Emayler settings.

For unattended scripts, create an API key under [Dashboard → API Keys](https://app.emayler.com/dashboard?tab=api-keys) and provide it in `EMAYLER_API_KEY`. A read key can inspect resources and search mail. A write key can also provision resources and update settings within its organisation.

```sh
emayler whoami
emayler domain list
emayler mailbox list
```

## Set up a domain and mailbox

```sh
emayler domain add example.com
emayler domain dns dom_yourid
emayler domain connect-status dom_yourid
```

For manual setup, publish the records from `domain dns` at your DNS provider. If automatic setup is supported, run `emayler domain connect dom_yourid` and open the returned URL to approve the changes with your DNS provider. Then check verification and create the mailbox:

```sh
emayler domain check dom_yourid
emayler domain dns dom_yourid
emayler mailbox create hello@example.com --name "Hello"
```

The `registrar`, `domain dns-preview`, and `domain dns-apply` commands require a server configured for registrar token storage and direct DNS writeback. Hosted Emayler currently supports manual DNS and Domain Connect.

For a hosted address, run `emayler domain claim my-studio` and then `emayler mailbox create hello@my-studio.emayler.email`. This requires hosted address availability on your account.

## Search, read, and draft

```sh
emayler mail list --limit 10
emayler mail search "invoice" --mailbox mbx_yourid
emayler mail read thr_yourid --message msg_yourid
emayler mail body msg_yourid
emayler draft save --mailbox mbx_yourid --to client@example.com \
  --subject "Invoice received" --body-file ./reply.txt
```

Search returns message and thread IDs. For additional pages, pass the returned `next_cursor` with `--cursor`. Use `--body-file -` to read draft text from stdin.

Drafts, mail export, and personal account operations use the signed-in account. Set `EMAYLER_ACCESS_TOKEN` to use a first-party user token from an authenticated integration. An explicit access token takes priority. An API key takes priority over saved OAuth login for commands that accept a key.

## Manage the dashboard from scripts

`emayler --help` lists the available commands. Use `emayler domain --help` for a command group or `emayler domain connect --help` for a specific command.

| Area | Examples |
| --- | --- |
| Organisation | `settings get`, `settings rename`, `stats` |
| Mailboxes | `mailbox update`, `mailbox access`, `mailbox assign`, `alias create` |
| Members | `member list`, `member invite`, `member remove` |
| Billing | `billing invoices`, `billing checkout`, `billing portal` |
| Migration and export | `migration start`, `migration get`, `account export` |
| Credentials | `key list`, `key create`, `app-password list` |

Checkout and portal commands return URLs for completing payment and subscription changes. Available operations depend on the same plan, role, and feature settings as the dashboard.

Use the web app to create sending credentials, change sign-in credentials, enroll a passkey, or delete the account. These operations require the corresponding first-party session or account controls.

Commands that accept structured input use `--data <file>` or `--data -` for stdin. Use the fields documented in the [Emayler API reference](https://emayler.com/docs/api). For example, with a write-scoped `EMAYLER_API_KEY` set:

```sh
printf '%s\n' '{"name":"automation","scopes":["read"]}' | emayler key create --data -
```

Successful results are written as JSON to stdout. API errors go to stderr with a nonzero exit code. POST commands accept `--idempotency-key` so a script can reuse the same key on a retry. Downloads use `--output <new-file>`, or `--output -` for raw bytes on stdout.

For a development API, set `EMAYLER_API_URL` to its HTTPS origin or a loopback HTTP origin. The default is `https://api.emayler.com`.
