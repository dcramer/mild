# Vercel

How to set Mild up on Vercel. How it runs there is [runtime.md](runtime.md). It runs in production; the Deploy Button is untried ([TODO.md](../TODO.md)).

You need the **Pro** plan (Hobby runs crons once a day; Mild ticks each minute), Neon Postgres and a Redis database from the Vercel Marketplace, and your own Google OAuth client.

## One click

[![Deploy with Vercel](https://vercel.com/button)][deploy]

It copies the repository, adds Neon and Upstash, and asks for the Google client's id and secret and three secrets (`MILD_KEY`, `MILD_SESSION_SECRET`, `CRON_SECRET`). Make the Google client (step 2) first; add its redirect URI once Vercel gives the project an address.

If the site says `REDIS_URL` is missing, copy Upstash's `redis://` or `rediss://` address into it and redeploy.

[deploy]: https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fdcramer%2Fsift&project-name=mild&repository-name=mild&env=MILD_GOOGLE_CLIENT_ID%2CMILD_GOOGLE_CLIENT_SECRET%2CMILD_KEY%2CMILD_SESSION_SECRET%2CCRON_SECRET&envDescription=Your%20Google%20OAuth%20client%20and%20three%20secrets.&envLink=https%3A%2F%2Fgithub.com%2Fdcramer%2Fsift%2Fblob%2Fmain%2Fdocs%2Fvercel.md%23one-click&products=%5B%7B%22type%22%3A%22integration%22%2C%22protocol%22%3A%22storage%22%2C%22productSlug%22%3A%22neon%22%2C%22integrationSlug%22%3A%22neon%22%7D%2C%7B%22type%22%3A%22integration%22%2C%22protocol%22%3A%22storage%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22integrationSlug%22%3A%22upstash%22%7D%5D

## 1. The project

Import the repository as a Vercel project (Root Directory `./`) and deploy it as it is: Vercel adds databases only to an existing project. `vercel.json` sets the framework, the build (`next build`, then the migration) and the cron. The first deploy has no database; the site lists what's still missing.

- Keep **Enable access to System Environment Variables** on. Workflow needs `VERCEL_DEPLOYMENT_ID` and Mild needs `VERCEL`; without them every run fails, or Mild tries to open PGlite.
- Turn on **Skew Protection** (Settings, Advanced). An installed app stays open for days; without it, a screen from an older deploy fails to load.

Then add Neon and Redis from the Storage tab.

## 2. The Google client

The project's production domain is your Mild's address: `https://<project>.vercel.app`, or your own domain once added. In Google Cloud:

1. [Create a project](https://console.cloud.google.com/projectcreate) and select it.
2. [Enable the Gmail API](https://console.cloud.google.com/apis/library/gmail.googleapis.com).
3. [Set up the consent screen](https://console.cloud.google.com/auth/overview): app name `Mild`, audience External, your own address for support and contact.
4. [Create a client](https://console.cloud.google.com/auth/clients): type Web application, authorised redirect URI `https://<your domain>/auth/callback`. Keep its id and secret.
5. [Data Access](https://console.cloud.google.com/auth/scopes): add `https://www.googleapis.com/auth/gmail.modify`, `https://www.googleapis.com/auth/gmail.settings.basic` and `https://www.googleapis.com/auth/gmail.send`, which is asked for only when someone lets Mild send from a mailbox.
6. [Audience](https://console.cloud.google.com/auth/audience): add each Gmail address as a test user; only they can sign in. In Testing, Google ends each sign-in after 7 days; publishing ends that but may need verification ([the modes](gmail.md#signing-in)).

## 3. The environment

For Production. A variable still named `SIFT_…` is read while its `MILD_…` name is unset.

| Variable | |
| --- | --- |
| `DATABASE_URL` | Neon's pooled address. |
| `DATABASE_MIGRATION_URL` | Optional, and better: Neon's unpooled address for the owner role, with `DATABASE_URL` then a role that owns nothing (`CREATE ROLE sift LOGIN PASSWORD '…'`), so row-level security holds Mild itself. |
| `REDIS_URL` | The Redis database's `redis://` or `rediss://` address. |
| `MILD_GOOGLE_CLIENT_ID`, `MILD_GOOGLE_CLIENT_SECRET` | From step 2. |
| `MILD_KEY` | Encrypts the credentials and mail Mild stores ([secrets.md](secrets.md)). `openssl rand -base64 32` |
| `MILD_SESSION_SECRET` | Signs sessions; changing it signs everyone out. `openssl rand -base64 32` |
| `CRON_SECRET` | Vercel sends it with each cron call; nothing without it can start a tick. `openssl rand -hex 32` |
| `MILD_URL` | Only when the dashboard is opened somewhere other than the project's production domain: that address, `https://sift.example.com`. Digests link to it. |
| `MILD_CHATGPT_SIGN_IN` | Only to change how people sign in to ChatGPT ([cli.md](cli.md#models)). |
| `MILD_CLOUD` | `true` only when this Mild serves other people. Adds terms, privacy and security pages, which Google asks for before publishing. They speak for you; read them first (`web/src/views/legal.tsx`). |
| `SENTRY_DSN` | Optional: a Sentry project's DSN, to send errors and traces there ([architecture.md](architecture.md#errors-and-traces)). Each deployment is tagged with its `VERCEL_ENV`. |

Until every required one is set, the site lists what's missing.

## 4. Deploy again

Redeploy production so the build migrates the database. Open your address and sign in with Google; the first account owns the install, and the page walks through setup. Until you turn Mild on in Settings, Gmail changes only for mail you answer yourself. Logs are the project's function logs.

## Previews

A preview migrates whatever `DATABASE_URL` it's given, and production then refuses a database a newer Mild migrated. Give previews their own database (a Neon branch per preview) or no Preview variables at all. Crons run only in production.

## Upgrading

Push to the production branch. The build migrates first, with no way back down, so back up with Neon's tools before an upgrade you might undo.
