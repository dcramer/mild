# Runtime

One codebase runs as `mild run` on a machine and as functions on Vercel. Decided 2026-11-16.

## The rule

Every request and every piece of work starts with nothing in memory and keeps nothing after it returns.

| Kind | Where | Lost when |
| --- | --- | --- |
| The record: mail, decisions, actions, rules, credentials, preferences | Postgres | Never, short of retention |
| Brief: locks, sign-ins in progress, quota, pass status | `Ephemeral`, every key with a TTL | Expiry or restart; a retry fixes it |

Postgres holds nothing brief; `Ephemeral` holds nothing that can't be lost. Nothing is queued but Workflow runs.

## The core

`createSift(host)` (`src/sift/sift.ts`) gives each host three things: `respond(Request)` for the API and sign-ins, `work(piece)` to do one piece of work from its ids, and `tick()` to find what's due and start a Workflow run for each piece.

| Work | Due when | Run key |
| --- | --- | --- |
| A pass per mailbox | a cheap look finds something, or the person asks | `pass:<mailbox number>` |
| Upkeep per person | once a day | `upkeep:<person>` |
| Going through an inbox, or applying a rule to it | a run isn't finished (going through needs a model) | `inbox:<mailbox number>:<run>` |
| Copying a mailbox for Inbox | a copy isn't finished and Inbox is on | `copy:<mailbox number>` |
| A test run | it's running and there's a model | `eval:<person>:<run>` |
| Digests | Mild is on and a digest label's hour has passed with mail to list | `digest:<person>` |

Timed work is skipped while a mailbox's sign-in has expired.

### The look

Before a pass, the tick checks whether there's anything to do. It reads the record first (changes to confirm, decisions to carry out, mail waiting for a model, the day's first sync, a failed last pass). Only if that's empty, and the mailbox's gap has passed, it reads Gmail's history from the cursor (2 units a page). Mild's own changes are taken out first, so archiving mail doesn't start a second pass.

- **The gap** (`lookGap`, `src/work/gap.ts`) is a tenth of how long ago the latest mail arrived, between one minute and ten. Busy mailboxes are looked at every tick; quiet ones every ten minutes. Only Gmail waits; the record is read every tick.
- **An expired sign-in** starts nothing until Gmail answers again.
- **A press** (Check now, applying a rule) starts the person's passes without looking. An answer starts none: it's carried out in Gmail before its reply, so it never waits behind a pass, and the next tick tries again what Gmail failed. Check now (`POST /api/look`) looks at most once a minute per mailbox. The page asks on its own only once per opening, when it opens or comes back on a time already late: one call each, and only after Mild was away from the screen.
- **"Checked 3m ago"** turns yellow past 15 minutes: the gap's ceiling plus a tick and a pass, so later means something is stuck. A time the page opened on may only be old on the device, so it shows as checking, not yellow, until that look is done.

### Runs

- **One run per key at a time.** A run holds its key until it ends; starting the same piece meanwhile is skipped. Unfinished work is due at the next tick.
- **Keys name a mailbox by number, never address.** Workflow stores keys unencrypted on a machine, and a hash of an address can be guessed.
- **A sync that can't finish** (the same history for over an hour) is sent to Sentry once.
- **A stuck run** (begun over 30 minutes ago) is logged and sent to Sentry every minute. Nothing ends it for Mild.
- **Nothing is kept after a run** (`experimental_retention: 0`) but its ids and status.
- Each kind of piece is its own workflow, so Workflow's dashboard names them.

## Hosts

One Next.js app is the whole server on both hosts. Each process builds its host once (`src/sift/instance.ts`), kept on `globalThis` since Next.js may load the module once per bundle.

| | `mild run` | Vercel |
| --- | --- | --- |
| Before serving | migrates, re-encrypts, builds the page | the build migrates and re-encrypts (`src/vercel/migrate.ts`) |
| Server | `next start` (`next dev` under `mild dev`) | functions |
| Each minute | `mild run` calls `/api/cron` with a secret from the home | Vercel Cron with `CRON_SECRET` |
| A piece of work | Workflow's Local World, in the home's `workflow/`; 5-minute limit | Workflow's Vercel World; 300 seconds less a minute |
| `Ephemeral` | memory, or Redis with `REDIS_URL` | Redis |
| Database | PGlite or Postgres | Postgres (Neon) |
| Settings | environment, the home's `.env`, and `.env` where Mild started | environment |

Memory is fine for one `mild run`. Two processes, or any host with instances, need Redis.

Next.js also reads the checkout's `.env` files. `vercel env pull` writes production's values into `.env.local`, so a checkout with one points `mild run` at production.

**Listening.** Mild listens on one address: `127.0.0.1`, or `--host`'s. The forwarded scheme is believed only on loopback, where every peer is this machine (`tailscale serve` included). Anywhere else every request is plain HTTP, and Google won't sign anyone in.

**Restarts.** The Local World keeps its queue in memory, so on start `instrumentation.ts` sends every unfinished run again. Stopping finishes requests under way, then closes the store so PGlite shuts down cleanly. `mild reset-db` moves `workflow/` aside with the database.

**Tests.** The browser tests and verify-sift run this same app with the fake Google (`tests/google.ts`, through MSW at Google's real addresses) and a stand-in model on `globalThis`, the one seam a test reaches. There's no setting only tests use.

### On Vercel

Setup is in [vercel.md](vercel.md). Packages that read files beside themselves are in `serverExternalPackages`; migrations are copied in with `outputFileTracingIncludes`. Each route sets `maxDuration` to `MAX_DURATION_S`. Workflow writes its routes into `app/.well-known/workflow/`; its webhook route is rewritten away, since Mild makes no webhooks.

Every mailbox's work is its own run and function call, so mailboxes never wait on each other. More mailboxes cost more runs, not more latency. A Workflow run hasn't been seen on Vercel yet.

## What it costs

Cost follows mail, not time ([AGENTS.md](../AGENTS.md#cheap-to-run)). Figures are for one mailbox getting about 300 messages a day, on Vercel Pro (its $20 credit covers usage first). None is measured against a real mailbox yet.

| | A month | Follows |
| --- | --- | --- |
| The minute tick | 43,200 calls; Gmail history about 4,300 times when idle | time |
| Passes | idle: 30 (2,900 while a rule is a Gmail filter); mail spread out: about 8,100; in 6 bursts of 50: about 330 | mail |
| Workflow events, 6 a pass | idle: about 360; spread out: about 49,000 (about $1); bursts: about 2,200 | mail |
| Model calls | one per message no rule answers | mail |
| Mute | one indexed read per new message; a reply in a muted conversation asks no model | mail |
| Inbox on | every new message read whole (60 units) instead of headers (20). Mail outside the inbox and what the person sends adds about 3,000 reads and passes | mail |
| Inbox storage | about 30 KB a message: a year at 400 a day is about 4.7 GB | mail kept |
| Inbox pictures | `cid:` images fetched once, 20 units each, up to 1 MB | mail kept |
| Drafts | saved at each pause; given to Gmail once left two minutes | presses |
| The composer | one request per pause while typing an address; files streamed, never kept | presses |
| The rule dialog | the same while typing an address; a sender reads the newest message of each, newest first, until 8 match | presses |
| Inbox search index | about 3 ms and 2 KB a message. A search reads every index (70 ms for 100,000 on a laptop) then decrypts about 50 messages | mail kept; searches |
| Copying a mailbox, once | 100,000 messages: about 6 million units, about 21 hours (26 on Vercel), about 3.2 GB stored, no model | once |
| Check now | one call and a history page per press | presses |
| Checking for a newer answer | Two indexed database reads per decision, about 18,000 a month. No extra Gmail calls, functions or workflow steps. | mail |
| Forwarding | per message a rule forwards: one send (100 units), 20 a file; no model. Receipts at a few a day are a few thousand units a month | mail forwarded |
| Security keys | one indexed read per `/api/` request for whether the person has one; a check a day | requests |
| Answers | one call and about 25 units each: a label read (20), then the change (5). No pass of its own | presses |
| Confirming an Inbox press | one label read (20 units) per lost Gmail reply. Already moved mail costs two feed writes per conversation to correct a stale device | lost replies and repeated presses |
| The page's copy | two small writes per change; one `/api/sync` call every 30 seconds while visible | mail; visits |
| Reading ahead | one `/api/messages` call for new messages in a list's top 10 | visits |
| Search beyond the window | 5 units a search, up to 400 for headers; nothing unless pressed | presses |
| Ask | about $0.003 a press on a small model | presses |
| Digests, two labels | 180 Workflow events, 60 model calls (about $0.30), 60 inserts | a day |
| Contacts | one call when opened or searched, then every 2 minutes | presses |
| Agents | one call a tool, plus one an hour for a token; no stream held open. An agent making 100 calls a day is 3,000 | what the person asks of it |
| The page | built once and served as files; three `/api/` calls on opening | presses |

Mail read, moved or labelled in Gmail starts a pass too, which can double the spread-out figures. Whether sending a draft or Gmail's own marks show up in history is not yet checked ([TODO.md](../TODO.md)).

## Expectations

Each message is read from Gmail at most once of each kind ([AGENTS.md](../AGENTS.md#read-gmail-once), `tests/read-once.test.ts`):

| Gmail, per message | Units | When |
| --- | --- | --- |
| Headers | 20 | new inbox mail with Inbox off |
| Whole message | 60 | the model needs the text; every new message with Inbox on |
| Thread labels | 40 | a reply the model judges, before Inbox has copied the mailbox |
| A change | 25 | each change Mild makes |
| Has the owner written to them | 5, and 20 for each sent message looked at, 10 at most (one, unless it was an automatic reply) | once per sender, cached; weekly while the answer is no |
| History | 2 a page | each look |

**Quota.** 300 messages a day is about 24,000 units (32,000 with Inbox on), 0.3% of the daily allowance. Only copying a mailbox for Inbox uses the whole quota.

**The page.** Every `/api/` read answers from the database, except three counts only Gmail knows, kept 5 minutes: going through the inbox, how much there is to copy, and a rule's look at the inbox.

**Speed.** `pnpm scale` (`scripts/scale.ts`) times every read on a seed of 15,000 messages: under 125 ms at p95 once analyzed (unanalyzed, Activity's summary took 20 s). At 100,000 messages, Inbox's first page is 430 ms at p95 and a conversation 6 ms. Not yet measured on Neon.

## Code

- `src/sift/`: what every host shares; `flow.ts` is the only file Workflow transforms. It isn't src/app, which Vercel's builder would mistake for the page's and deploy without a queue (`tests/vercel.test.ts`).
- `app/`, `next.config.js`, `instrumentation.ts`: the page, headers, route handlers, and the World started with the server.
- `src/cli/`: the commands and `mild run`'s host. The command line never loads the app's own modules.
- `src/vercel/`, `vercel.json`: the Vercel host.
- Tests: `tests/runtime.test.ts` (no module state outside the hosts), `tests/look.test.ts` (when a tick starts work), `tests/flow.workflow.test.ts` and `tests/restart.workflow.test.ts` (runs), `tests/network.test.ts` (listening), `tests/vercel.test.ts`.
