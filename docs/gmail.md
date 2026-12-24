# What Gmail's API gives Mild

What Mild can use directly, and what it has to do itself. From Google's documentation as read on 2026-11-15; re-check before relying on a limit. Mild holds `gmail.modify` and `gmail.settings.basic` (both restricted), and `gmail.send` (sensitive) for a mailbox whose person allows it.

## Used directly

| Need | API | Units | Notes |
| --- | --- | --- | --- |
| Find new mail | `users.history.list` | 2 | A history id usually lasts a week, sometimes only hours; a 404 means resync with a bounded search. Lists label changes too, with no time and no word on who made them. New mail isn't always listed as added (undocumented), so Mild also reads any unrecorded message history names and takes it as new if it's in the inbox and recent. New mail can also be listed as added before it has `INBOX`; with Inbox on it's then recorded as kept, so when `INBOX` comes and it's recent and never decided, it goes back to triage. |
| Where history starts | `users.getProfile` | 1 | The current history id, and how many messages the mailbox holds. |
| Search | `users.messages.list` | 5 | Resyncs, going through the inbox, applying a rule, "has the owner written to them", finding a digest or sent mail by Message-ID, copying for Inbox, searching older mail. `after:`/`before:` take epoch seconds (a date means midnight Pacific). `resultSizeEstimate` can be well off. |
| Read a message | `users.messages.get` | 20 / 60 | Metadata (headers and labels) is 20; `full` is 60. Attachments need `full`. Mail read whole anyway is read once at 60, not 20 then 60. |
| Who took part in a thread | `users.threads.get` | 40 | `minimal`: each message's labels (`SENT` marks the owner's). Only for a reply the model will judge, and not once Inbox holds the thread. |
| Change labels | `users.messages.modify` | 5 | Archive, spam, read, any label. |
| Put a message in the mailbox | `users.messages.insert` | 25 | Digests. Sends nothing. |
| Send | `users.messages.send` | 100 | With `gmail.send`, through the upload address (up to 35 MB). Gmail threads a reply only when References or In-Reply-To name the thread and the subject matches, so the server sets all three. Mild sets its own Message-ID so a lost answer can be looked for before sending again. |
| Drafts | `users.drafts.*` | 10–15 | Kept as a message labelled DRAFT, made again on each update; sync skips that label. |
| A message's file | `users.messages.attachments.get` | 20 (assumed) | By the part's `attachmentId`. Whether that id lasts isn't documented; on refusal Mild reads the message once more for fresh ids. |
| Let Mild send | OAuth `include_granted_scopes` | | Asks for `gmail.send` alone; the new token keeps earlier grants. The account picker can return another account, which is refused. |
| Many at once | `users.messages.batchModify` | 50 | Up to 1,000. Not used: each change gets its own audit row. |
| Labels | `users.labels.*` | | `mild/newsletters` is a label with a slash. Names compare without case, so Mild matches that way. `labels.get` on `INBOX` counts the inbox for 1 unit. |
| Filters | `users.settings.filters` | | Match from, to, subject, a query, attachment, size; add or remove labels. Up to 1,000; no update; duplicates refused. Adding `SPAM` isn't documented, so Mild never does. New mail only; `to` matches Cc and Bcc. |
| The owner's addresses | `users.settings.sendAs.list` | 1 | Aliases and their signatures (sealed). `pending` ones were never confirmed and don't count. Read on the day's first sync. |

Quotas (projects created since 2026-05-01):

| Per | Units | |
| --- | --- | --- |
| User, minute | 6,000 | 100 full reads. Steady state: [runtime.md](runtime.md#expectations). |
| Project, minute | 1,200,000 | Per install. |
| Project, day | 80,000,000 | Not raisable. A 200-message-a-day mailbox uses about 33,000. |

## Signing in

From Google's OAuth docs as read on 2026-11-20. The mode is set in the Google Cloud project, which Mild can't read.

- **Testing:** refresh tokens end 7 days after consent, however often they're used. Signing in again starts a new 7 days. Google then refuses with `invalid_grant`, which Mild treats as an expired sign-in. At most 100 test users.
- **Production, unverified:** no 7-day end, but an unverified-app screen and at most 100 people over the project's life.
- **Production, verified:** no limits, but restricted scopes need Google's verification (TODO.md).
- **Internal:** only the project's own Workspace accounts, never `@gmail.com`.
- **Personal:** only the account that made the project; chosen once at setup. Whether it allows Gmail's scopes is untested.

In any mode a token also ends when revoked, after six months unused, when the password changes, or when one account passes 100 live tokens on one client (the oldest ends silently). Mild keeps only the newest.

## Available, not used yet

- **Push** (`users.watch`): Gmail notifies a Pub/Sub topic within seconds; changes still come from `history.list`. Renew at least weekly. Notifications can be dropped or late, so polling stays as the fallback. Pub/Sub only pushes to public HTTPS, so `mild run` would pull instead.
- **Threads** (`users.threads.modify`): changes every message in a thread; later ones don't inherit it.

## Not checked against real Gmail

- Whether a filter's `from: @example.com` excludes subdomains, as Mild's domain rules do.
- Whether Gmail later rewrites a filter (Mild would see it as "changed").
- How snoozing shows in history. If it removes and restores `INBOX`, Mild records two answers.
- Whether Gmail keeps Mild's Message-ID on sent mail. If not, a lost answer leads to a second send.
- Whether editing a filter in Gmail keeps its id ("changed") or replaces it ("gone").

## Not in the API

| Feature | Status |
| --- | --- |
| **Block a sender** | Not exposed. Mild marks the message spam and writes a rule for the sender. |
| **Unsubscribe** | No API. Mild sends the one-click request itself (RFC 8058, `src/actions/unsubscribe.ts`). Lists that need an email can't be left. |
| **Report spam or phishing** | Only by applying `SPAM`. |
| **Mute** | Not in the API. Mild keeps its own and archives each later reply ([inbox.md](inbox.md#the-readers-presses)). |
| **Snooze** | Not in the API. |
| **"People I've emailed"** | Not in the API. Mild searches sent mail per address and caches it. Gmail's out-of-office replies are in Sent too, marked `Auto-Submitted: auto-replied`; some other programs' replies carry no mark. |
| **Forward** | Needs a verified forwarding address, which only a Workspace admin's service account can add (`gmail.settings.sharing`). Mild forwards by sending a copy itself, for a rule that says to ([architecture.md](architecture.md#rules)). |
| **Delete** | Trash is possible, permanent deletion needs full access. Mild does neither. |
