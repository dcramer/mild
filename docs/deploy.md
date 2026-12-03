# Deploying

Mild is one container and one volume. The volume is the home directory (`/data`): settings, the database and the credentials. Everything below uses the compose file; `C` stands for `docker compose -f docker/compose.yaml`.

No image is published yet, so an upgrade is a rebuild from the checkout.

## Upgrade

```sh
git pull
C build
C up -d
```

- **Back up first.** Mild migrates when it starts, and there's no way back down: an older Mild refuses a database a newer one migrated.
- Being down a few seconds costs nothing; Mild resumes from its Gmail history cursor.
- Without Docker: `git pull`, `pnpm install`, restart `mild run`.

## Back up

The database is PGlite in `database/`. **Copying it while Mild runs can give one that won't open**, so stop Mild first.

```sh
C stop
C run --rm --no-deps -v "$PWD:/backup" --entrypoint tar sift czf /backup/sift-home.tgz -C /data .
C start
```

This writes the archive as the container's user (uid 1000), so the current directory must be writable by it.

With a Postgres server (`DATABASE_URL`), back the database up with the server's own tools (`pg_dump`, or the host's backups), and the home directory as above for the rest.

On a Postgres server, give Mild two roles: the owner as `DATABASE_MIGRATION_URL`, and a login that owns nothing (`CREATE ROLE sift LOGIN PASSWORD '…'`) as `DATABASE_URL`, so Mild can't alter tables or switch off row-level security.

The archive holds mail: encrypted with `MILD_KEY` set (except labels and what was decided), plain without it. Keep it where you'd keep mail, and keep the key elsewhere. A `.env` in the home is in the archive.

## Restore

```sh
C stop
C run --rm --no-deps -v "$PWD:/backup" --entrypoint sh sift -c 'rm -rf /data/* /data/.env && tar xzf /backup/sift-home.tgz -C /data'
C start
```

What an old backup doesn't know:

- **Mail since.** Gmail keeps history about a week; past that, Mild searches the last 7 days of the inbox and misses anything older. Go through the inbox from the dashboard.
- **Changes since.** They aren't in the log, so they can't be undone from Mild.
- **A ChatGPT sign-in.** Its refresh token changes on every use, so sign in again in Settings. API keys and Gmail are unaffected.

## Restricting egress

Not done. The container drops capabilities and is read-only, but can reach any host.

| Host | For |
| --- | --- |
| `gmail.googleapis.com`, `oauth2.googleapis.com` | Gmail and its token |
| `api.openai.com`, `auth.openai.com`, `chatgpt.com` | OpenAI and ChatGPT |
| `api.anthropic.com`, `api.x.ai`, `openrouter.ai`, `ai-gateway.vercel.sh` | Other model providers |
| The `SENTRY_DSN` ingest host | Errors and traces |
| Any host a sender's `List-Unsubscribe` names, port 443 | One-click unsubscribe |

This list is read from the code, not measured; check it against a real run first.

Docker can't filter by hostname and these hosts have no stable IPs, so the workable shape is an internal network with a forward proxy that allows `CONNECT` only to these hosts. The Google libraries read `HTTPS_PROXY`; Node's `fetch` needs `NODE_USE_ENV_PROXY=1`.

**Unsubscribing can't go through that proxy.** Its host comes from an email, so no allowlist names it, and a proxy would resolve the name again after Mild's public-address check (`src/actions/unsubscribe.ts`). It needs its own tiny relay container with outside access and nothing else: no volume, no credentials. Mild hands it one URL; it resolves, checks, sends the fixed POST and returns the status. Until that exists, restricting egress means giving up unsubscribing.
