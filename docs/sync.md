# Sync

The dashboard keeps an encrypted copy of the person's mail in the browser and draws Inbox and the reader from it. The server sends only what changed. Opening a screen or a conversation, J and K, filters and presses wait on nothing; the network only catches up. For review, labels, rules and settings still read the server until each moves onto the copy.

The design follows mail clients built this way: Fastmail's offline client on JMAP (a counter per account, "changes since", a fresh start when a cursor is too old), Linear's sync engine (a write is done when the client has caught up to its number), and Proton Mail (a per-device key). Sources are at the end.

## What the page holds

- Every conversation with a message in the inbox now, with all its recorded messages.
- Across all the person's mailboxes; the mailbox switch narrows it in the browser.

Everything else still asks the server: search, Ask, Sent/Archive/Spam, Activity, Contacts, sender pages. Those reload when the feed says something they're built from changed, instead of polling.

The copy fills newest first, then the text of the top 10 conversations, then the ones beside whatever is open. Inbox says it's empty only once the whole copy has arrived. A message's HTML is still a frame from the server.

## Records

A conversation is one record (`SyncedConversation`): its messages as the list and folded rows show them, and what Mild thinks of the newest. It's one record because archiving the last inbox message takes the whole conversation out of the window. Message text isn't in the feed; the reader fetches it (`GET /api/message`). Encrypted fields stay `held` and are drawn through `reveal`.

## The feed

`GET /api/sync?since=<cursor>` returns `{ cursor, reset, more, mailboxes, conversations }`.

- A null `conversation` means gone or out of the window.
- `reset` means drop everything and take the whole window again, 200 a page. Sent for no cursor, an unreadable or old-format one (`SHAPE`), one older than `purgedThrough`, or one ahead of the counter (a restored backup).
- Otherwise, conversations changed since the cursor, up to 500, each read whole now.
- `more` means ask again at once.
- `mailboxes` lists the person's mailboxes; the page drops conversations from any not listed.

Behind it:

- **One counter per person** (`sync_heads`). Database triggers give a conversation the next number whenever any of its messages, decisions, answers or kept text change, so no write path can forget.
- **Numbers in commit order.** The trigger takes the number by updating the person's counter row, which stays locked until commit. A Postgres sequence wouldn't work: it can hand out 12 to a write that commits before 11.
- **Gone is remembered 30 days**, then `purgedThrough` moves past it and older cursors get a reset.
- **Turning Inbox on or off, or a new key,** makes every page start again.
- **A preview is kept with the text** (sealed), so a page of 200 never decrypts their whole text.

## Writes

Every write's reply carries the person's counter (`x-sift-seq`). The page shows the change at once, and it's done when the copy reaches that number. A refusal undoes it on the page. If a device still lists mail Gmail already moved, pressing Archive or Spam sends that conversation through the feed again. Nothing is queued while Mild is unreachable, except presses in the outbox (below).

## On the device

Each browser has its own random 256-bit key, kept as one of the person's sign-ins on the server and named by an HttpOnly cookie (`sift_device`, 400 days). Until 2026-11-21 the server released it each session, as Proton does; it moved onto the device because every opening waited on it.

- **Kept non-extractable** in IndexedDB (`web/src/lib/device.ts`), with the frame's data beside it (session, settings, usage, For review's list), each sealed and tagged with its build. Every page is the same for everyone, so the service worker serves it at once and the page draws from what it kept, then asks Mild. Another build's data isn't drawn.
- **Every other screen's last answer** is kept the same way (the newest 300), so a screen draws what it showed last time on its first frame and asks Mild at once.
- **Encrypted** with AES-GCM through WebCrypto. Readable on disk: ids, times and Gmail's label ids, which the server also keeps plain.
- **Drafts** are sealed separately from screen reads so an update or a full cache never evicts unfinished writing. Where the browser cannot encrypt, the tab keeps it in memory until Mild saves it.
- **Wiped** (key, frame, reads, drafts, copy, outbox) at sign-out after the outbox is sent, when Mild says nobody's signed in, and when Mild no longer knows the device. Sign-out also deletes the key on the server and sends `Clear-Site-Data`.
- **Safari** deletes storage after 7 days unvisited unless installed; installed, the page asks for persistent storage.

It protects against another account on the same machine and against a device after sign-out. It doesn't protect against someone with this browser's files while still signed in (the key sits beside the copy), or against injected scripts or malware. [security.md](security.md) lists it.

## In the browser

All in `web/src/lib/copy.ts`.

- **TanStack DB** (`@tanstack/react-db`, pinned at a release candidate). One `conversations` collection with its own sync: it fills from the device, says it's ready after the first 120, decrypts the rest when idle, then follows the feed. Changes go in 500 at a time so the page can draw between. Its own storage isn't used, since it isn't encrypted.
- **Inbox's list** is a live query on it. Search and Ask still go to the server.
- **The reader** draws a conversation from the copy at once; only the text and Mild's row wait. The top 10 are read ahead in one call; others when the pointer rests on a row for 200 ms.
- **Presses go through an outbox** (`web/src/lib/outbox.ts`), kept on the device before they're sent and shown at once. Archive, Spam and Block wait while their Undo toast shows. If Mild can't be reached, presses wait; if it's busy, they retry after 2, 4, 8 and 16 s; if refused, they're undone with a toast. One conversation's presses go in order. Sending twice is safe, since the executor checks labels first. A tab closed before sending has its presses taken by the next.
- **One tab asks the feed**, chosen with Web Locks, and shares replies over a `BroadcastChannel`. A new tab asks once for itself so it doesn't wait.
- **When it asks:** after the first screen draws, every 30 seconds while visible, on return, when Mild is reachable again, and after every write.
- **Without WebCrypto** (plain HTTP), nothing is kept on the device; the copy is fetched each time.

Measured on verify-sift's seed with 60 ms network and 150 ms per reply: Inbox reopened went from 861 to 690 ms, opening a conversation from 357 to 237 ms, J from 272 to 88 ms. With the frame on the device, a reload shows rows in 277 ms where a server-drawn frame took 1.2 s. A first visit without the service worker is slower (1.1 s against 376 ms).

## What it costs

- **Requests:** the feed asks twice a minute; with nothing new it's one indexed read.
- **Writes:** two small updates per conversation change. 33,000 conversations leave a few MB of rows.
- **A device's first copy:** about 600 bytes a message; a 2,000-message inbox is about 0.5 MB compressed, once.
- **The page:** TanStack DB adds about 84 KB compressed.

See also [runtime.md](runtime.md#what-it-costs).

## Order of work

1. The server. Built: `tests/api/sync.test.ts`, `tests/changes.test.ts`.
2. The browser copy, Inbox and the reader on it. Built: `e2e/inbox.spec.ts`.
3. For review on the copy.
4. Remove what it replaces: polling, and server reads the copy now draws.

## Sources

- Fastmail: [offline architecture](https://www.fastmail.com/blog/offline-architecture/), [offline mail storage](https://fastmail.com/blog/offline-mail-storage), [offline sync](https://www.fastmail.com/blog/offline-sync/); JMAP [RFC 8620](https://www.rfc-editor.org/rfc/rfc8620.html), [RFC 8621](https://www.rfc-editor.org/rfc/rfc8621.html); [RFC 7162](https://www.rfc-editor.org/rfc/rfc7162.html).
- Linear: [delta sync](https://linear.app/blog/rebuilding-delta-sync-read-path), [a reverse-engineered account](https://github.com/wzhudev/reverse-linear-sync-engine).
- Replicache: [backend strategies](https://doc.replicache.dev/strategies/overview), [per-space version](https://doc.replicache.dev/strategies/per-space-version); Postgres on [why a sequence isn't commit order](https://www.postgresql.org/message-id/30939.1465743698%40sss.pgh.pa.us).
- Proton Mail: [persisted sessions](https://github.com/ProtonMail/WebClients/blob/main/packages/shared/lib/authentication/persistedSessionHelper.ts), [client key](https://github.com/ProtonMail/WebClients/blob/main/packages/shared/lib/authentication/clientKey.ts), [encrypted search](https://proton.me/blog/engineering-message-content-search).
- The browser: [non-extractable keys](https://lists.w3.org/Archives/Public/public-webcrypto-comments/2015Feb/0037.html), [`Clear-Site-Data`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Clear-Site-Data), [WebKit's storage limits](https://webkit.org/tracking-prevention/).
- [TanStack DB](https://tanstack.com/db/latest/docs).
