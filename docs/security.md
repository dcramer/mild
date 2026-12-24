# Security

How Mild keeps one person's mail from anyone else. Decided 2026-11-15, changed 2026-11-16 (see Not end to end). Where the code doesn't do something yet, this says so; the plan is in TODO.md.

## Hold as little as possible

Everything stored or sent (a column, a log line, telemetry, what the model is sent) needs a reason, a lifetime and a form from the table below. Message text and HTML are kept in three places only: mail the person answered for (a year, or until deleted), what Mild read (30 days), and, with Inbox on, their mail within the chosen window.

## What is stored, and how

| What | Stored as | Who can read it |
| --- | --- | --- |
| Message text, HTML and headers | Encrypted, bound to person, mailbox, message and part | The server |
| Gmail tokens, model sign-ins | Encrypted, bound to person and purpose | The server, which uses them while the person is away |
| Security keys' public keys, agents let in, where a rule forwards | Encrypted, bound to person and key or rule | The server |
| Inbox's search index | A keyed Bloom filter per message ([below](#the-search-index)) | The server; the database shows how alike two of one person's messages are, not which words |
| Sender addresses and domains | A keyed hash per person | Nobody, from the hash |
| Rule conditions and names, proposals, a change's details, a decision's reason, the person's words to the models and what they suggested, digest reasons | Encrypted; conditions found by keyed hash | The server |
| The browser's copy and frame ([sync.md](sync.md)) | AES-256-GCM under a key per browser; ids, times and label ids plain | That browser until sign-out |
| Labels, conditions in the person's own words, actions, decisions, times, costs | Plain | The server, which gives them to the model |

- **Encrypted** means AES-256-GCM under the install's key through `src/secrets.ts` ([secrets.md](secrets.md)). What a value is for is its associated data, so a value moved to another message, rule, mailbox or person doesn't open.
- **The install's key** is `MILD_KEY`, in the environment, never in the database or repository.
- **Keyed hash** is an HMAC with a key derived per person (`keyedHash`). A plain hash wouldn't do: addresses are guessable. Per person, the database can't show that two people hear from the same sender. It only answers "are these equal"; search and sorting decrypt in Mild. A new key re-hashes everything Mild re-encrypts. Without a key, the hash is the value.

## The search index

Postgres can't search encrypted text, so each message Inbox keeps has a Bloom filter of its words and word starts, per field ([inbox.md](inbox.md#search)): a few hundred bytes to 4 KB, each term setting 7 bits chosen by an HMAC under a search-only key per person (`searchHash`). A table of hashed words was rejected: about 30 times larger, and it would show which messages share each word, so common words could be named by frequency.

What someone with the database but not the key learns:

- **Roughly how many different words a message has.** Its encrypted length says as much.
- **How alike two of one person's messages are**, since a word sets the same bits across their mail. Which bits are which word needs the key.
- **Whether their messages may hold a word they planted.** Someone who can both mail the person and read the database can send a one-word message, find its bits, and look for them elsewhere, with about one false match in a few hundred. This is the real cost. A salt per message would end it, but then every search would read every index into Mild: seconds for a large mailbox instead of one query.
- **Nothing across people,** since the key is per person.

A new key moves every bit.

## Not end to end

Decided 2026-11-16: mail isn't sealed to a key only the browser holds. Mild reads stored mail while the person is away (examples for the model, test runs, search), and sealing would end that. It would also protect less than it seems: the server holds a Gmail token that reads the whole mailbox anyway.

## Keeping people apart

1. **Mild's own checks** are the guard. Every query goes through the person's handle, which adds them to every read and write, and every table keys on the person so no row can point at another's. A test runs every route as two people.
2. **Row-level security** is the second line: forced on every person's table, with Mild connected as a role that owns nothing and can't bypass it. Migrations run as another role (`DATABASE_MIGRATION_URL`). With that set, Mild refuses to run as a superuser, a BYPASSRLS role or an owner; without it, it runs as the owner and warns. PGlite runs as its superuser inside Mild's own process, where anyone who could run a statement could read the folder anyway.
3. **Encryption** means a leaked database without the key shows labels, the person's own condition words, and what was decided and done, but no sender, content or credential.
4. **The host's** encryption at rest and TLS.

## A stolen session

A session cookie alone reads the person's mail and can change what Mild does with it. On Vercel everyone must have a security key; elsewhere it's optional. Someone with one is asked for it once a day in each browser, so a copied cookie reads nothing on its own, and again just before anything that would send their mail elsewhere (a rule that forwards). The first key needs a Google sign-in made just then. This doesn't stop someone who has the person's Google account, or the server and its key: either can already read and send their mail.

## An agent let in

An agent the person connects ([mcp.md](mcp.md)) reads their mail as they would, and with "Look and change" acts as them, without the daily security key. It's let in only with the key just used, can never send or forward, and stops the moment it's removed. What it reads goes wherever its maker sends it, and a message it reads may try to give it orders.

## What it doesn't cover

- **A leak with the key.** The database plus `MILD_KEY` opens everything, Gmail tokens included.
- **A server under someone else's control.**
- **Mail while it's classified.** The model provider is sent what it needs: the message to judge it; sender, subject and why Mild placed it for a digest.
- **A digest in Gmail**, which lists senders and subjects like any mail.
- **A browser's files while signed in.** The key sits beside the copy ([sync.md](sync.md#on-the-device)).
- **Mail being read.** HTML passes through the server to a sandboxed frame that runs only Mild's one script (allowed by hash) and loads nothing, so opening mail tells no sender. The frame has no origin and no network.

## What follows from it

- What's stored encrypted is never drawn into HTML on the server: it's `Confidential` to the page and shown only through `reveal`.
- Server logs may name a mailbox, never a sender.
- Nobody running Mild reads a person's mail, and no tool is built that would show it (Google's Limited Use).
- Deleting a person is one statement, after their Gmail access is revoked. Backups keep data no longer than stated retention.
- A session names the person and the mailbox, so a removed address reconnected by someone else opens nothing.
- Once `MILD_KEY` is set, a plain credential is refused, so none can be planted.
- A model provider's error is recorded as its status and kind, never its text, which can quote the request.
