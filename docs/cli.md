# Command line

The CLI sets Mild up and starts it. Rules, labels, the record of changes, undo and the choice of model are in the [dashboard](dashboard.md) and have no command.

From a checkout, `pnpm mild <command>` runs it from source.

| Command | What it does |
| --- | --- |
| `mild init` | Set Mild up, resuming where it stopped. Once finished, it lists each step's setting and redoes the one you pick. |
| `mild run` | Read and classify mail, and serve the dashboard. The one process to keep running. |
| `mild status` | What is set up, and how much Mild has recorded. |
| `mild dev` | `run` with `next dev`, reloading as code changes. Takes `run`'s options. |
| `mild reset-db` | Moves the local database and `workflow/` aside (`database.<time>`), so Mild starts empty. For a database made with migrations since replaced. Refused while Mild has it open; not for Postgres. `pnpm db:reset` runs it. |

`--home <dir>` works with every command. When working on Mild, use a scratch directory so your real mail is left alone.

![mild init](images/cli.png)

## `mild run`

| Option | Effect |
| --- | --- |
| `--port <port>` | The dashboard's port for this run. |
| `--host <address>` | Listen on this address instead of `localhost`. A container uses `0.0.0.0` and lets its port mapping decide who can reach it. |

`run` migrates the database, re-encrypts stored secrets under the current key, builds the page, and starts Next.js on `localhost`. From another machine, use `tailscale serve` with `MILD_URL` set to its address (`mild init` does both); it's the only way off the machine Google will sign someone in at.

Each minute Mild checks every mailbox and works on those with something to do. Changes in the dashboard apply from the next pass; a change to a setting needs a restart.

## Models

Each person picks a model in Settings: ChatGPT, or an OpenAI, Anthropic, xAI, OpenRouter or Vercel AI Gateway key.

ChatGPT sign-in is set per install by `MILD_CHATGPT_SIGN_IN`:

- `device-code` (default): enter a code at OpenAI. Goes through Codex's backend, which OpenAI doesn't document for other tools.
- `redirect`: OpenAI's documented Sign in with ChatGPT. OpenAI only returns to `127.0.0.1`, so the person pastes the address of the page that won't load into the dashboard.

Changing it signs everyone out of ChatGPT.

## Files

Everything is in one directory, `~/.config/mild` (`$XDG_CONFIG_HOME/mild`), or `--home` / `MILD_HOME`. Back it up or move it as one.

| File | What it is |
| --- | --- |
| `.env` | Settings: `MILD_DASHBOARD_PORT`, `MILD_URL` (where people open it; digests link there), `DATABASE_URL`, `DATABASE_MIGRATION_URL`, `REDIS_URL`, `MILD_CHATGPT_SIGN_IN`, `SENTRY_DSN`, and `MILD_CLOUD` (`true` when serving other people; adds terms, privacy and security pages). The environment wins. |
| `database/` | The database (PGlite), unless `DATABASE_URL` is set. |
| `database.lock` | Which process has the database open. |
| `workflow/` | Workflow's runs. |
| `google-client.json`, `dashboard-key` | The Google client and the session secret. Owner-only. |
| `setup.json` | How far `init` has got. |
