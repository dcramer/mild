# Architecture

Mild reads new Gmail mail, says which of the person's labels each message is, and does what that label says. Most mail is placed by rules the person wrote, without a model.

## Labels and rules

Two questions are kept apart: what a message is (a label), and what happens to it (the label's action, or a rule's).

- **Labels are the person's**, one list for all their mailboxes. Each has a name (Title Case), a description the model reads, a Gmail label, and an action: keep, archive, digest, mark spam or block, plus optional mark read and unsubscribe. At most thirty (`MAX_LABELS`): every label is a choice the model weighs and the person answers with. A label's id and Gmail label never change, so renaming orphans nothing.
- **A good label is narrow enough that one action fits all of it.** Cold outreach is; Marketing is not, since wanting it depends on the sender, which is a rule per sender.
- **Leave in inbox** is Mild's own default for mail no label fits. It always keeps, has no Gmail label, can't be changed or removed, and is drawn first in every list of labels, as a choice, not a fallback. Its id is still `everything_else`; the model knows it as `leave_in_inbox`.
- **Nothing is read from Gmail until the person has a label of their own** (`dueWork`). Their last one can't be removed.
- **Starting labels** come from a model call of their own (`src/prompts/proposal.ts`, recorded in `label_proposals`): the person says what they want in their own words and keeps what fits. It never suggests block, and prefers Digest for routine mail where now and then one matters.
- **A removed label stays in the record** (`removed_at`) so history still names it. Removing takes out its rules, their Gmail filters and its examples; waiting mail with it goes back to the person. Adding the same name brings it back.
- **The action is always the person's**, never a model's. Mail is held for them only when nothing could place it, the model wasn't sure, or a protection stopped Mild.
- **Digest** is archive plus a daily message listing what was archived ([Digests](#digests)).
- **Block** marks the message spam, then writes a rule so the sender's later mail is that label without a model. Gmail's block list isn't in its API ([gmail.md](gmail.md)). Only when the message passed DMARC, and never for someone the person has written to.

### How a message is decided

Cheapest first. Each step names a label or passes; the first answer wins.

| Step | Where | Cost | Status |
| --- | --- | --- | --- |
| Gmail filters | Gmail, even while Mild is down | none | built, when the person asks per rule |
| Mute | `src/triage/muted.ts` | one indexed read | built |
| Rules | `src/triage/stages/rules.ts` | none | built |
| Small classifier | `src/triage/stages/classifier.ts` | ~$0.0001 | built, no provider wired |
| Model | `src/triage/stages/model.ts`, `src/model/` | one call | built; used only with Mild off so far |
| Fallback | `src/triage/pipeline.ts` | none | built |

- **When the model isn't sure, the answer is `review`**: the message stays and the person is asked. A suggested label cannot trigger a rule that waits for it. Nor is the model told of such a rule: it says what happens to mail of the label, not that this is any. Where such a rule outranked one that needs no label (a sender's receipts, over all their mail), the one that needs none decides instead, unless the model's guess is the label waited for. If the person answers while the model is working, their answer stands.
- **A failed model call decides nothing.** The message is tried again next pass. After three failures that were its own fault (`MAX_ATTEMPTS`), only rules run on it, and otherwise it goes to For review as Unlabelled. Provider errors that say nothing about the message don't count; three in a row mean the provider is down, and the pass stops asking. Each call has a 60-second timeout and no retries inside the SDK.
- **With no model connected**, mail no rule covers waits undecided.
- **A reply in a conversation the person muted is archived**, with no label, and carried out Mild on or off since the mute was their press (David, 2026-12-08). As in Gmail, it comes to the inbox instead when sent to them alone, or when it names them in To or Cc where nothing earlier in the conversation did.

### Rules

A rule is conditions, then a label, an action, or both:

- **Conditions → action** ("from this address: archive"). A sender's standing (Trusted, Unwanted, Blocked) is this kind, for exactly that address or domain with nothing else. Trusted is a rule to Leave in inbox.
- **Conditions → label**, optionally with its own action.
- **Conditions, when it is label L → action.** Waits for another step to say what the mail is, then decides what happens.

Details that matter:

- **A rule is for all the person's mailboxes, or for the one it names** (`mailbox`). That is which mailbox the mail came to; which address it was sent to, an alias or a group's, is `to`.
- **Values in one condition are alternatives**; different conditions must all hold. A rule may have a name, shown in place of its conditions.
- **"Sent to"** matches To, or the list the mail came through (List-Id). Cc alone doesn't, and nor does the list when the owner is in To or Cc too.
- **A display-name condition** must be paired with an address or domain, since anyone can put any name on mail.
- **A condition in the person's words** needs a model to check it, and a label for the model to answer with.
- **Which rule wins:** the most specific, whatever each does (David, 2026-12-22: narrow always beats broad): more conditions; an exact sender over a domain; a whole name over part; a rule that waits for a label over one that doesn't. A condition on a fact, or the mailbox, counts half. A tie goes to the rule that keeps the mail, then to the earlier. A rule Mild wrote never beats one of the person's that keeps the mail, however broad.
- **Rules Mild writes itself** (only when it blocks) never hide mail from someone the person has written to.
- **A rule whose label was removed** does nothing.
- **The rule dialog** opens on the rule in words, filled in by the person's model from what they said (`POST /api/rules/draft`, recorded in `rule_drafts`). Its only extra tool looks up senders already in the record. Nothing is made until the person adds it. Typed by hand, an address is suggested: a sender from everyone they have mail from, bulk too; "sent to" from their own addresses, then their address book; a forward from the address book ([inbox.md](inbox.md#the-composer)).
- **A domain never takes in its subdomains** (David, 2026-12-22): trusting a company would also keep the promotions it sends from one. The rule dialog lists the subdomains the person has mail from, to tick, and the rule names each; its panel lists those it leaves out. `*.example.com` is refused, since it would match nothing.
- **Forward** (decided 2026-12-08, mainly for receipts to an expense address) is what a rule with no label of its own does: it sends a copy of new mail the rule decides to the address it names, and archives it, as Gmail's Forward would (text, HTML and files), from that mailbox (`src/work/forward.ts`). Gmail's own forwarding needs a verified address, which its API doesn't offer a personal account. The risk is someone with the person's Mild session quietly sending their mail elsewhere, so:
  - it's only for someone with a security key ([below](#who-may-use-it)), and a rule that forwards is made or changed only with the key checked in the last five minutes;
  - the rule names a sender or domain and has no condition in words. It may wait for a label (David, 2026-12-08: a sender's receipts among their other mail), so a model only narrows mail from senders the person named. Describing a rule may fill in the address, only one the person wrote (`readRuleDraft`); they still save it with their key;
  - only new arrivals that passed DMARC can be forwarded, with Mild and Inbox on and sending allowed. Going through the inbox or applying a rule to existing mail never forwards it.
  - the decision keeps the forwarding rule's version through an archive retry. Editing or removing the rule, replacing the decision or turning Mild off before the send stops the forward.
  - every try is a `forward` action of the decision, sent or refused with why, and Activity says it on the row. One Message-ID per message and address, so a pass run again never sends twice. A rule that forwards is never a Gmail filter.

### Message facts

One set of facts about each message (`src/triage/facts.ts`), read by rules, the model and the page:

- **From headers, at sync:** unsubscribe header, list id, bulk and auto-generated marks, DMARC/SPF/DKIM, the bulk mail service, reply-to elsewhere, how the owner is addressed (counting their aliases), whether it's a reply, Gmail's category and importance marker. The importance marker is Gmail's guess, never an answer from the person.
- **From the body, when a model will judge it:** attachments, tracking pixel, how many sites it links to, click-tracking, links to the sender's own domain.
- **From the thread, for a reply:** how many came before and whether the owner wrote one.
- **The model is told only what is there**, and not tracking or link facts, which make any click-tracked mail look like phishing.
- **Rules can ask about** most facts (`RULE_FACTS`). A fact not known fails its condition. A rule that asks about attachments or a tracking pixel makes Mild read each message whole before the rules.
- Whether mail reads as AI-written, or its language, is a model's judgement, not a fact.

## Learning

Answers become examples the model is shown. Rules change only when the person makes them.

- **An answer says what one message is, and nothing more.** It records the label, does what the label does, and keeps the message as an example. It never makes a rule.
- **Mild proposes one kind of rule:** when the person twice in a row gives one sender's mail of a label a different action than the label's. Accepting opens the rule dialog on it. Agreeing proposes nothing.
- **Gmail teaches too.** Each sync reads what the person did to mail Mild decided (moved it back, archived what Mild kept, changed its label) and records it as their answer, without carrying it out again. While Mild is off, doing in Gmail what Mild suggested counts as agreeing. Nothing done while the history cursor was expired is seen.
- **A rule is copied to Gmail as a filter** only when the person asks.

## Layout

```
src/
  cli/        the `mild` command and `mild run`'s host
  vercel/     the Vercel host and its build step
  sift/       what every host builds: the app, the dashboard's controls, sign-ins
  config.ts   the home directory and its paths
  secrets.ts  encrypts credentials and stored mail
  telemetry.ts the only module that imports Sentry
  ephemeral/  short-lived state (locks, sign-ins in progress, quota): memory or Redis
  store/      the only module that opens a database: schema, migrations, queries
  triage/     pure: the decision steps, facts, the rule language
  prompts/    pure: every model prompt besides the verdict, and how its answer is read
  digest/     pure: a digest's message and when it is due
  actions/    the only path that changes a mailbox
  gmail/      the only module that talks to Google
  dashboard/  the JSON API, sign-in and sessions
  work/       what a tick does: passes, sync, triage, going through the inbox, upkeep
  learn/      answers, answers read from Gmail, label and rule suggestions
  model/      the only module that talks to model providers (pi-ai)
  refusal.ts  an error written for the person; the only kind the page is shown
app/          Next.js: a page per screen, and the Vercel functions
web/          the dashboard page and its design system
public/       icons and the service worker
tests/        synthetic fixtures only
docker/       Dockerfile and compose file
```

Boundaries are enforced by lint; see [AGENTS.md](../AGENTS.md).

## Gmail

- **Scopes:** `gmail.modify` and `gmail.settings.basic`, plus `gmail.send` only for a mailbox whose person allows it ([inbox.md](inbox.md)). The first two are restricted, so each install brings its own Google Cloud OAuth client. A client left in Testing ends every sign-in after 7 days ([gmail.md](gmail.md#signing-in)); Mild learns this from the first lapse and then warns two days ahead.
- **First connect** starts from now. Mild never sweeps the existing inbox unasked.
- **Sync and triage are separate.** Sync records messages and moves the cursor 50 at a time, so a failed fetch resumes where it stopped. Triage works on recorded messages with no decision, whether or not sync has finished: a sync gets half a pass's time.
- **Gmail's history can name mail Gmail no longer has**, thousands at a time, without saying it was deleted. Sync remembers what it read and couldn't record (`Ephemeral`, until the cursor moves), reads it again only if history says something new of it, and makes at most 50 such reads a pass (`SPARE_READS`).
- **Changes** come from `users.history.list` (2 quota units a call). New mail isn't always listed as added, so an unrecorded inbox message that arrived since the last sync counts as new. An expired cursor (404) means: take a new one and search the last 7 days. A message Mild changed while the history was being read keeps the labels Gmail gave back for that change. History doesn't say who changed a label, so Mild cancels its own changes against its log; what's left is the person's.
- **Quota:** every call waits for its mailbox's share of 6,000 units a minute instead of failing on a 429. The count is shared across instances.
- **Reads:** once per message ([AGENTS.md](../AGENTS.md#read-gmail-once)). Headers only (20 units) unless the model or Inbox needs the text (60). Text read is kept before anything uses it: in `mail_bodies` while Inbox is on, in `read_bodies` for 30 days otherwise.
- **Archive takes the conversation**, as Gmail's does: earlier recorded inbox messages go with it, undone together. Left alone: a message the person answered for, one from someone they've written to, and the whole conversation if they wrote in it. Spam stays per message.
- **Digests** are put into the mailbox with `users.messages.insert`, which sends nothing. Each has its own Message-ID so a retry can check before inserting again.
- **Filters:** at most 1,000 per account, no update (delete then create), new mail only. `validateFilter` refuses forwarding, trash, spam, mark read, criteria with no positive match, and fact conditions.
- **Unsubscribe:** see [Unsubscribing](#unsubscribing).

## The run loop

`mild run` serves the dashboard and ticks every minute. A tick finds what's due and starts a Workflow run for each piece: a pass per mailbox when a cheap look finds something to do, each person's daily upkeep, digests at their hour, and the next slice of an inbox being gone through or a test run. How this runs without a process is in [runtime.md](runtime.md).

- **Nothing is queued but runs.** What's due is found in the record, so a tick needs nothing from the last. A piece already running isn't started again.
- **Off by default.** Each person turns Mild on in Settings. While off, decisions are suggestions (`carry_out` false) and are never carried out later. The exceptions are what the person pressed for: their own answer, and a rule they applied to the inbox.
- **Decide, record, then act.** The decision is written before any change, and its `outcome` says what happened: `none`, `done`, `skipped` (with a reason), `failed` or `unknown`.
- **The person's answer is carried out as they give it**, in the same request, and what Gmail failed goes first in the next pass, before sync.
- **Nothing is dropped.** A change that couldn't be tried stays unsettled for the next pass. One that failed is tried twice more (`CHANGE_TRIES`), then settled `failed` and sent to Sentry. It's never shown as an alert.
- **One account failing doesn't stop the others.**

## Actions

`src/actions/executor.ts` is the only code that changes a message:

1. Settle any earlier unconfirmed action on it.
2. Read its labels. If it's gone or out of the inbox, stop.
3. Log the intended change and current labels as `pending`.
4. Send one label change with only what differs.
5. Check the labels Gmail returns and record `done` or `failed` (`unknown` if the call errored).

`unknown` and `pending` are settled by reading the mailbox, never by replaying. For an Inbox press whose reply was lost, Mild checks Gmail before telling the page whether it landed. In Gmail a message gets only its label (`mild/newsletters`), never a marker of Mild's own; the log already says what Mild did. Spam is refused unless a search shows the person never wrote to the sender. Undo reverses exactly what the action changed, keeps later changes by the person, and is itself logged.

## Rules as Gmail filters

A rule can be copied to Gmail as a filter so it runs while Mild is down: only when the person asks, per rule, and only while Mild is on. It's written to every mailbox the rule is for and tracked per mailbox (`rule_filters`).

- **Which rules qualify** (`filterFor`, `src/triage/filter.ts`): only those where the filter can never do something Mild wouldn't. Refused: rules that wait for a label or use the person's words; spam, mark read and digest; list id, display name, fact conditions or exceptions; a learned archive rule; values that would change a Gmail search; and a rule another rule could overrule.
- **Gmail differs**: a recipient also matches Cc and Bcc, and subject words match whole words. The dialog says so before the person agrees.
- **Mail a filter archives never reaches Mild**, so it isn't recorded or unsubscribed from.
- **Writes** go through `src/actions/rule-filters.ts`: validated, logged, then read back. A failed write is retried up to three times.
- **Tracking:** every 15 minutes at most, Mild lists the filters and marks each `active`, `changed` (edited in Gmail, left alone), `gone` (deleted in Gmail, not put back) or `outdated` (replaced while Mild is on).

## The model

When no rule decides, one model call does. It is not an agent.

- **Its only tool records a label** from the person's list, or `unsure`, with a one-line reason. Anything else is a failed call.
- **It's given what code gathered first:** the facts, the body (cut to 4,000 characters), how much the sender has sent, what the person said their earlier mail was, and whether they've written to them.
- **It's shown up to six of the person's own answers** (about 1,200 tokens) chosen by how alike the mail is: same sender name, same kind of subject, same sender, same domain, then one of each label. Each is one line of facts, sender, subject and 300 characters.
- **The email is marked untrusted.** It comes last, every body line starts with `| `, and header text is quoted. The worst an injected email can do is get the wrong label, which can be undone.
- **Protections, whatever the model says:**
  - Mail from someone the person has written to isn't archived or marked spam on the model's word, unless the person's own answers already move that sender's mail of that label (at least three messages and 80%). An out-of-office reply isn't writing to someone, though spam is refused even for one.
  - Only a Digest label gets more leeway there, since the digest shows a miss the next morning: its 80% is against the sender's mail the person kept, not everything else they moved, and having written to a no-reply address doesn't count. Mail Mild left in the inbox unsure counts as kept.
  - Nor is a reply in a thread the person wrote in, or mail whose conversation has someone they wrote to.
  - `unsure` or an unknown label goes to review.
- **Its label is carried out only at 0.9 confidence or more** (`SURE`). Below that it waits for the person with the label as the suggestion. Leave in inbox is the exception: unsure of it, Mild leaves the mail there without asking, since a wrong guess hides nothing.

### Providers

Models are reached through pi-ai. Each person signs in to their own under Settings and pays for it. Keys in the environment are never used, since they would speak for everyone.

- **Ways in:** ChatGPT, or an API key for OpenAI, Anthropic, xAI, OpenRouter or Vercel AI Gateway. Only the big labs' small models are offered.
- **ChatGPT** signs in one way per install (`MILD_CHATGPT_SIGN_IN`): a device code by default, which goes through Codex's undocumented backend; or `redirect`, OpenAI's documented Sign in with ChatGPT, where the person pastes back the `127.0.0.1` address OpenAI sends them to. Switching signs everyone out.
- **Prices** are shown per 1,000 messages, from the person's own recent calls. Through ChatGPT they're shown at API prices (`≈`), which the plan covers.
- **Reasoning effort** is the person's choice: low (default), medium or high.
- **Switching provider** signs in to the new one before signing out of the old, so a model is always in use.
- Until a model is connected and every mailbox has a label, every screen is the setup steps.
- AWS and Google SDKs are removed by `overrides` in `pnpm-workspace.yaml`; a new provider may need its SDK put back.

## Teaching

While Mild is off, For review is where the person teaches it.

- **A suggestion** is a decision the person hasn't answered. Mail Mild left for review while on stays there until answered.
- **For review** lists one message a row, newest first, except one sender's waiting mail with the same label and name is folded into one row. The answer starts on Mild's label with a meter; the meter is full only for what Mild would do on its own.
- **Answering mail Mild already changed** takes that change back first.
- **Every answer is scored** right, wrong or "answered" (Mild had no suggestion).
- **Rules come from proposals and the Rules page**, always through the rule dialog. A standing (Trust, Unwanted, Block) is the one-press exception, with Undo, and never replaces a rule that says more.
- **Waiting suggestions follow rules and labels as they change** (`src/learn/redecide.ts`), with no model. Mail the person answered is never touched.
- **A rule can be applied to the inbox.** Mild searches Gmail for what it names, shows the newest five it would decide and roughly how many, and only acts on the press. It then works through up to 10,000, 250 a tick, with no model.
- **Every answer keeps an example**: the text Mild holds, cut to 4,000 characters. Kept until deleted or for 365 days; deleting one keeps the answer.
- **Test runs** replay the model over up to 200 examples and score it against the person's answers. Only the person starts one, since every example is a paid call. Each example sees only answers given before it arrived.
- **Contacts** lists everyone with mail in the record, newest first. People the person wrote to who never wrote back aren't there: Mild only keeps hashes of them.

## State

One Postgres database: PGlite inside Mild locally (in the home's `database/`), or a server at `DATABASE_URL`. With `DATABASE_MIGRATION_URL`, Mild migrates as the table owner and runs as `sift_app`, which owns nothing.

- **Migrations:** change `src/store/schema.ts`, then `pnpm db:generate`. What Drizzle can't express is a custom migration. A database from a newer Mild, or one whose migrations were since changed, is refused. When two branches each add a migration, generate again after merging.
- **Each person's data is theirs alone.** Every table but `users` and `accounts` carries `user_id`, with row-level security forced even for the owner. Every query runs as `sift_app`, and the query builder (`src/store/own.ts`) adds the person to every read and write first. Tests check both. See [security.md](security.md).
- **PGlite** is one process's: Mild holds `database.lock`. It has no autovacuum, so the tick analyzes tables that grew by a tenth.
- **Queries** use Drizzle's builder from `src/store/query.ts`. No SQL text names a table. A transaction awaits only the database. A failed statement never reports its bound values.

### Tables

- **messages:** one row per message seen: encrypted headers, keyed hashes of sender and domain, labels (kept current from history), facts. No body.
- **decisions:** append-only. Each is a suggestion or to be carried out, says if it's the person's answer, and has an outcome. A newer decision settles an unsettled older one as `skipped`.
- **actions:** every mailbox change, with labels before and after; also filters, digests and sent mail.
- **model_runs:** every model call about a message, with tokens and cost, failed or not.
- **feedback, examples:** answers, and the text of what was answered.
- **read_bodies:** text and HTML Mild read with Inbox off, kept 30 days.
- **mail_bodies:** the person's mail for Inbox, only while it's on, deleted in the same write that turns it off ([inbox.md](inbox.md)).
- **mail_copies:** progress copying a mailbox for Inbox.
- **digests, label_proposals, rule_drafts, proposals, eval_runs, eval_results.**
- **labels, rules, mailboxes, preferences, correspondents, drafts, addresses.**

Labels are never deleted, only marked removed, so every label a row names exists.

### Retention

Daily upkeep deletes messages nothing has happened to in 365 days, with everything recorded about them (`RETENTION_DAYS`). It keeps a message while it waits to be decided, while its example is kept, while a change to it is unsettled, or while it records an unsubscribe. With Inbox on, mail in the inbox or the chosen window is kept. A new table referencing `messages`, `decisions` or `model_runs` must be added to `pruneOld`, or the prune fails.

### Deleting

Removing a mailbox or a person is one statement; every table cascades. Google's sign-in is revoked first (failure doesn't stop removal). A person's only mailbox can't be removed on its own. When the owner is deleted, the earliest remaining person owns the install. Gmail filters and labels Mild wrote stay in Gmail.

## The home directory

Everything is in one directory: `~/.config/mild` (or `--home`, `MILD_HOME`; Docker uses `/data`), so it can be backed up or moved as one. [cli.md](cli.md#files) lists what's in it.

- **Settings** are environment variables (`ENVIRONMENT`, `src/config.ts`), only what a deploy must say. Locally they're in the home's `.env`; a variable already set wins. What a person chooses is in their `preferences`.
- **Credentials and mail are encrypted** with `MILD_KEY` from the environment, never stored beside them ([secrets.md](secrets.md)). Each value names its key; `MILD_OLD_KEYS` can still read; `mild run` re-encrypts everything at start. A credential whose key is missing stops Mild at start, naming it. Without any key, Mild stores them plain and says so.
- **Encrypted** besides credentials: mail text and HTML, headers, rules' conditions and names, proposals, a change's details, a decision's reason, and the person's words to the models. They're found by keyed hashes. Search decrypts in Mild, narrowed first by a keyed Bloom filter ([security.md](security.md#the-search-index)).

## Dashboard

One Next.js app serves the API (`src/dashboard/`) and the page (`web/`), under `mild run` and on Vercel.

### Who may use it

- **Someone signed in with Google as a connected account.** One sign-in both grants Mild access and proves ownership. The first person owns the install. Who may sign in is set by the Google client (test users, or anyone once published); Mild keeps no list of its own.
- **Each person sees only their own.** A request gets only its person's database, through `People.open(id)`. Every query filters by scope, `?mailbox=` only narrows, and a write to someone else's data is refused as if the thing didn't exist.
- **Sessions** are a signed cookie, 30 days, renewed daily while used. Removing the mailbox ends it.
- **Security keys** (passkeys or hardware keys, WebAuthn, `src/dashboard/security-key.ts`), decided 2026-12-08 so that a stolen session can't make Mild forward mail. Required on Vercel (David, 2026-12-08): someone signed in without one can only add one (or sign out), straight after the Google sign-in or after signing in again, and can't remove their last. Optional on a machine of one's own, which only its owner's machines reach; forwarding needs one everywhere. With a key, every `/api/` route but the check, the session and signing out answers 403 until the key is checked in that browser, once a day (`sift_key`, a signed cookie), and a write marked `fresh` (adding or removing a key, a rule that forwards) wants a check in the last five minutes. The first key is added only straight after signing in with Google again (`/auth/login?for=key`); an emailed link was rejected, since anyone with the session can read the inbox. Google may sign someone already signed in to it straight through. A key works only at the address it was added at (a preview's own, on Vercel), and never at an address by number (127.0.0.1); with keys only for other addresses, one is added here as a first is.
- **Google returns a browser only to `localhost` or HTTPS on a real domain**, so a server is reached through `tailscale serve`. The client must be a Web application.
- **Agents** the person lets in use some of the same routes over MCP, by a token and never the cookie ([mcp.md](mcp.md)).
- **Checks:** only this machine's own names (against DNS rebinding), and every write from the page itself (Origin, JSON, a custom header).
- **Public pages:** `/terms`, `/privacy` and `/security`, only with `MILD_CLOUD=true`, for a Mild run as a service for others. Questions go to the repo's issues until there's an address.

### What it does

It manages everything: answers, on/off, the model, labels, rules, filters, undo, going through the inbox, checking now. It writes to the database, never a setting, so nothing needs restarting. What needs Gmail or the executor is passed in as `Controls`.

- **Counts are of messages**, where Mild first decided them, so a later answer doesn't count twice.
- **Going through the inbox** handles mail that was there before Mild, on request. It first says what it would take: how many, how many need the model, and the cost. Then it works through up to 10,000 a mailbox (`REACH`), 250 a tick, deciding each conversation once by its newest message. Started while Mild is off, it only suggests, even after Mild is turned on.

### The page

- **Encrypted values are drawn only in the browser.** They arrive `Confidential` and the page shows them only through `reveal`; a server component that reaches it fails the build.
- **Mail is untrusted.** React draws it as text, and a message's HTML is shown only in a sandboxed frame from `GET /api/message/html`: cleaned on the way out, no scripts but Mild's one, no remote images until the reader presses Show images (HTTPS only, not remembered). There's no image proxy: on Vercel it would cost a call per image. Mild's script darkens designed mail colour by colour, folds quoted history, and fits wide mail.
- **Headers:** `PAGE_HEADERS` stop framing and referrers. A per-request CSP nonce was dropped on 2026-11-17: it only backed up React's escaping and made every page render per request.
- **Stack:** React, Tailwind, Mild's own design system on Base UI's unstyled parts ([design.md](design.md)). Only `web/src/system` imports Base UI, so swapping it touches those files alone.
- **Data:** Inbox and the reader read a copy kept encrypted in the browser ([sync.md](sync.md)); the rest reads through TanStack Query, in memory only. When Mild can't be reached, the page says so, pauses, and refuses changes rather than queuing them.
- **Addresses:** a route per screen; `/sender/<address>`, `/domain/<domain>`, `/rules/<id>`, `/labels/<id>`. Sender and domain pages are one page drawn once, reading the address in the browser, so no address is in the HTML. Search and its filters share one history entry, the open message gets another. Back returns to the results, then to the original list.
- **Every page is drawn once at build, the same for everyone**, so the service worker can keep it and the installed app opens with no request (docs/sync.md). Nothing that depends on the browser is drawn on the server.
- **Installed:** a manifest and service worker (`public/sw.js`) keep the pages and built files, never `/api/` or `/auth/`. A navigation that gets no answer in 8 seconds uses the kept copy. The app's icon shows the unread count while it runs. Sign-out clears everything the browser kept.
- **Updates:** every API reply names the server's build. When it changes, the next screen loads from the new build, and the page reloads itself when idle unless that would lose something being typed or a dialog.
- **Developing:** `mild dev` runs `next dev`, which reloads the page and `src/` alike.

## Unsubscribing

Gmail has no API for it, so Mild sends the one-click POST (RFC 8058) a mail client would. It's an extra on a label or rule, never a button, and runs only while Mild is on, after the mailbox change, and never for someone the person has written to.

- Only if the message passed DMARC, the address is plain HTTPS on the standard port, and it resolves to the public internet. The connection goes to the checked address; redirects aren't followed.
- Logged before the request. Never repeated for a sender it worked for; not retried for a week after a failure.
- `mailto:` lists are refused: Mild sends only what a person writes.

Code: `src/actions/unsubscribe.ts`.

## Digests

A Digest label archives its mail as it arrives, and once a day Mild puts one message in the person's primary mailbox listing it, with what may not belong there on top (`src/work/digest.ts`). It never sends.

- **When:** at the person's digest hour (7:00 by default) in their time zone, plus five minutes. Only while Mild is on and there's mail to list.
- **What:** one digest per label, covering all their mailboxes since the last one. Only Mild's own carried-out decisions; anything undone or answered since is left out.
- **May not belong** (`src/store/doubts.ts`), however many there are, grouped by why. Mail a rule of the person's placed is never doubted, unless they've removed the rule since. Of the rest:
  - They kept the sender's last one in the inbox, or gave it another label. Not where the digest has more than three of the sender's, which would bury everything else; the model is told instead, and if it can't answer, their newest is raised.
  - It's the first the label ever had from the sender, where the label's senders usually come back. Not for cold sales, where nearly every sender is new.
  - The model says it isn't a clear fit. One call, only when there's mail the record can't settle, shown sender, subject, time, why Mild placed it and what the person did with the sender's last; never a body. A reason with a link or address is dropped. If the call fails, the digest goes with what the record doubts; if it was cut off, it's made once more.
- **The rest** is one entry per sender, newest first, then one per repository for code notifications, busiest first. The email lists at most 150, the noisiest senders cut first, and links to the others in Gmail, in the mailbox they're in. A repository's name in a subject is anyone's to write, so who wrote is said beside it unless it was GitHub.
- **In Gmail** it's plain tables and inline styles, since Gmail drops much else. Moving a message to the inbox there corrects Mild, as it does anywhere.
- **In Mild** it's drawn from the record, not from the email, so it shows what's been answered since. What may not belong has its first lines and a label picker, and each sender opens in place. The email links here by the digest's own id (`/?digest=`), since Gmail's isn't known until it's in; with Inbox off, that opens the label's mail in Activity.
- **Safe to run again:** the digest is recorded before the model or Gmail is asked, and a retry looks for its Message-ID before inserting.
- **Never triaged.** With Inbox on it's mail like any other in Inbox's reader, drawn as Mild's own.
- **Not yet:** rules can't name Digest, no preview, daily only.

## Errors and traces

With `SENTRY_DSN` set, Mild sends errors, traces, logs and the tick's check-ins to Sentry (`src/telemetry.ts` on the server, `web/src/lib/telemetry.ts` in the page). Unset, nothing is sent.

- **Traced:** each piece of work, each message and step, each mailbox change, Gmail request, database statement (text with `$1`, never values), Redis call, and dashboard request. Every trace is kept.
- **Model calls** follow OpenTelemetry's GenAI names, one conversation per agent run. Only the label agent's prompt and answer are sent, since it's never shown mail (`SHOWS_PROMPT`).
- **Who:** each span carries the person's id and address. Messages, senders and domains appear only as keyed hashes (`traceIds`), the same ones the database holds.
- **The page** sends its own traces and timings, and reports a frozen frame of 500 ms or more as an error.
- **Never sent:** mail text, subjects, sender names or addresses, or prompts that contain mail. `scrub` runs on everything as a second line, replacing addresses. `invalid_grant` errors aren't sent; signing in again is the fix.

## Open questions

- ChatGPT by device code uses Codex's unofficial backend. Whether Sign in with ChatGPT covers a self-hosted server, and which models a plan offers, is unconfirmed. An API key works as a fallback.
- The model has run on real mail only with Mild off.
- Docker egress isn't restricted yet; unsubscribing needs its own relay first ([deploy.md](deploy.md)).
