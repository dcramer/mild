# Inbox

Inbox makes the dashboard a place to read and answer mail, with what Mild knows about each message beside it: its label, how sure Mild is, the sender's standing, and rules. It's optional. Turned on, Mild keeps a copy of the person's mail as far back as they choose, goes to Gmail only to change something or fetch mail it doesn't have, and asks Google for leave to send.

## What it's for

- Reading and answering mail as fast as in Gmail.
- Seeing mail the way Mild sees it: every row says what Mild thinks it is.
- Correcting Mild where you read: the reader has the answer in its toolbar. It does what the label does, as on the list; a label that moves the mail out goes back to the list, as Archive does, with Undo in its toast.

## The frame

On a desktop, sections are a column on the left (`Rail`): Compose, then Inbox, Activity, Labels and Rules. Inbox replaces For review while it's on and shows the unread count. At the foot: Mild's status line, the mailbox switcher and the account menu. On a phone, sections run along the bottom (`TabBar`) with Compose in the middle.

## Mailboxes

Every list shows all of a person's mailboxes unless the switcher narrows it to one. The choice is kept in the browser and sent as `mailbox`. A row names its mailbox only when several are shown.

## The list

Conversations run newest first. Each row shows who wrote, how many messages, the subject, a preview and when. Unread mail has a bold sender and subject on a slightly lighter row. A yellow question mark means Mild couldn't place the mail.

- **Pointing at a row** shows Mild's label with a meter, a dropdown to change it, and Archive, Spam and Block sender. The label has no column of its own, so the subject keeps the room.
- **Selected rows** get Archive, Spam, Block, Mute, and under More, Mark read and Mark unread (David: Mute matters more than Mark read). On a phone, Archive, Mute, Read or Unread, Spam and Block. Label for selected rows isn't built.
- **Rules Mild proposes** appear as rows from Mild, with Make a rule… and Dismiss.
- **Keys** follow Gmail's, except a key that changes mail is held with Shift: J/K, O or Enter, X, Shift+E, Shift+I, Shift+U, C, /, Z; in the reader R, A, F.
- **On a phone** a row is three lines with no check. Swipe left to archive, right to label; hold to select.
- **Changing the label** records the person's answer and does what the label does. A label that moves mail takes the row off at once, with Undo. In Inbox the answer is saved without being carried out (`carryOut: false`); Archive after it does what the label does. It's an ordinary answer, so it never proposes a rule.

### Sent, Drafts, Archive and Spam

Under Inbox, as in Gmail: Sent (conversations with a message the person sent), Drafts, Archive (nothing left in the inbox) and Spam (only what the person or Mild marked; Mild records nothing that arrives in spam). They're read from Mild, not the browser's copy. A row there only opens: moving mail back to the inbox isn't built.

## AI search

**AI search** sends a description such as “invoices from vendors this month” to the model once. It returns editable filters for senders, label, unread status and start date, plus any words to match. Editing or leaving the search discards a pending answer.

- The model is sent only the words, today's date, the labels, and sender look-ups. It only reads, and has no tool that sends, drafts or replies.
- A sender no look-up returned is refused, so the filter never names an invented address.
- Every word must be in one message, so "invoices or receipts" can't be said.
- Refused while Inbox is off or no model is connected. Each call is a `mail_asks` row.

Code: `src/model/ask.ts`, `src/prompts/mail-ask.ts`, `web/src/components/ask.tsx`.

## Search

Finds conversations where one message has every word typed, in its text, sender, recipients, subject or file names, ignoring case and accents. The last word may be the start of one. It searches all the mail Mild keeps, except Spam and Trash unless asked (`in:spam`, `in:trash`, `in:anywhere`). Results open over the dimmed inbox, newest first, until the search is closed. Each says why it's there: the words are marked in the sender, the subject and the line of the message that has them (`excerptOf`, `src/store/search.ts`). Those outside the inbox say Archived or Sent.

- **Gmail's operators** work where Mild holds the data (`searchOf`, `src/store/search.ts`): `from:`, `to:`, `cc:`, `bcc:`, `subject:`, `filename:`, `"phrases"`, `OR`, `{a b}`, `-word`, `in:`, `is:unread`/`read`/`starred`/`important`, `has:attachment`, `after:`, `before:`, `newer_than:`, `older_than:`, and `label:` for Mild's labels. Unknown operators are words, as in Gmail.
- **Enter** searches immediately or takes the highlighted suggestion. Typing and Enter never call the model.
- **Suggestions** offer operators and people as you type, lists and stores too, and the last five searches you opened mail from when empty. A name may be the last few words of a longer search (`invoice john sm`); picked, it replaces them with `from:` and the address. Clicking in a query just places the caret. The arrow keys reopen suggestions.
- **Escape** dismisses suggestions first, then closes the search, as Close search or a press on the dimmed page does. Clear keeps the field ready for another query. Back restores the list and filters from before the search.
- **From an open message** the same search is over it, on a desktop: Enter leaves for the results, and Back returns to the message. It searches where the list it came from does, or all mail from a page with no search of its own.
- **Older mail:** once Mild's copy runs out, and unless Inbox keeps all mail, a press asks Gmail for the same search before the window (`src/work/older.ts`). Headers are recorded; opening one reads it whole and keeps it. What was never opened goes at the next upkeep.

### The index

The text is encrypted, so search reads an index made as the text is written: per message, a Bloom filter of its words and word starts (three to six letters), keyed by a secret hash (`searchHash`, `src/secrets.ts`), 128 bytes to 4 KB. Postgres finds candidates by bit; Mild then decrypts them newest first and checks the words. False matches run from one in a few hundred to one in tens of thousands per word.

The index lives in the same row as the text, so it's deleted whenever the text is. Text kept before there was an index is indexed 1,000 a pass. A new key rebuilds every index. What it reveals: [security.md](security.md#the-search-index). Cost: [runtime.md](runtime.md#what-it-costs).

## The reader

One reader for every list (`web/src/views/reader/index.tsx`). It opens in the list's place with `?message=`, and Back or Esc returns to the list as it was.

- **Inbox opens a conversation**, oldest first. The newest and unread messages start open; others fold to sender, first line and time. Past five, the middle folds into "N more". Opening marks it read.
- **Files** are listed by name under the text. Each is fetched from Gmail when pressed and always downloaded, never shown at Mild's address, since an HTML or SVG file would run as the page. It's streamed, since Vercel caps unstreamed bodies at 4.5 MB. Mild keeps only names.
- **Pictures the HTML draws** (`cid:`) are fetched once after the text is kept, sealed beside it, and drawn as `data:`, so opening mail asks Gmail nothing and tells the sender nothing. Up to 1 MB each and 5 MB a message; larger ones are listed as files.
- **The bar:** back, Archive, Spam, Block sender, Mark unread, Mute (Unmute once muted), "3 of 19", previous and next, then Mild's answer for the newest message (one press to agree), Why, Keep as …, and the history.
- **Inbox shows nothing beside the conversation.** Other lists add a column with what Mild saw, the sender, their other waiting mail and history.
- **Answering:** Reply all, Reply and Forward under the conversation answer the newest message, the person's own included, as Gmail's do; each open message has its own. Where Reply all would reach no one extra, the press is Reply.

## The composer

New mail opens in a panel (C, or Compose); a reply or forward opens at the foot of the conversation. Where it's open is in the address, so a reload keeps it. With Inbox off nothing offers it.

- **From:** every mailbox and alias. One Mild can't send from yet says so and offers to ask Google. A reply or forward goes from the mailbox and address its message came to. Always shown while the lines are (a reply's fold hides it), as text where there's no choice: which address it goes from is never a guess.
- **To, Cc, Bcc:** each recipient a chip. An invalid address is marked red and holds Send. Bcc is delivered but removed from what everyone receives.
- **Address suggestions** come from the person's address book: everyone they've written to or had non-bulk mail from, people they wrote to first. (The book also holds bulk senders, for the search alone; never spam.) Each word typed must start a word of the name or address, the one rule wherever people are looked up, Contacts included. The first is highlighted and Enter or Tab picks them, but a whole address stays as typed. All of it is one part, `web/src/system/people-list.tsx`. Addresses are sealed and found by a keyed Bloom filter of word starts, so a new key empties the book until the pass refills it. A reply starts To on Reply-To or the sender; Reply all keeps everyone else on the line they were on, To or Cc, as Gmail does. A reply to the person's own message goes to whom it went.
- **Subject:** a reply's is set by the server ("Re: "); a forward starts on "Fwd: ".
- **Text** is plain. @ or + then a name adds that person to To. The Gmail signature of the From address goes under it after "-- ". A reply quotes its message as Gmail does, folded behind •••. A forward is new mail, a conversation of its own, with the original's files.
- **The kind menu** switches between Reply, Reply to all and Forward, keeping what was written, as pressing Reply or Reply all on a message with the other begun does, and offers Edit subject and Include original attachments.
- **Files:** by paperclip, drop or paste, 25 MB in all. Uploaded in 3 MB pieces (Vercel's request cap is 4.5 MB) and held encrypted in `uploads` until sent, or a day. A forward's files are fetched from Gmail as it's sent, never kept.

### Sending

- **Send** (⌘↵ or Ctrl ↵) first asks about a missing subject, or a file the text mentions that isn't attached.
- **Send & Archive** is what Send is on an answer to a conversation in the inbox: it takes the conversation off the list at once, but archives it only once the mail has gone: Undo or a failure brings it back. The archive is held in the tab, not the outbox's disk, until then, so a closed tab never archives what it didn't send.
- **Undo send:** the mail is held while the "Sending" toast shows. It goes when the toast goes, including when the page closes, if it fits in the 64 KB a closing page may send.
- **A failure** says "Not sent" with why, and Open draft brings it back.
- **Sending once:** the page makes a Message-ID at the first press and reuses it on retries. Only one send in that mailbox can claim the ID, even on simultaneous presses. A retry first looks for it in Gmail. Gmail's search lags, so a retry is refused for two minutes after a failed try that isn't found yet (`SETTLE_MS`). Once Gmail takes it, the press succeeds even if recording fails.
- **The server builds the reply headers** from its own record (conversation, subject, References), never from the page.
- `sendMail` (`src/actions/send.ts`) refuses unless Inbox is on, the mailbox may send and From is one of its addresses. It sends plain UTF-8 text, refuses header values that could break a line, and logs each try before it. A send can't be undone.

### Drafts

This browser seals drafts with its device key as the person writes. At each pause Mild saves a copy in `drafts` so another device can pick up where they left off. A draft with nothing of the person's own in it is kept nowhere. Drafts lists them.

- **Gmail's Drafts** get a copy once a draft has been left alone two minutes (`DRAFT_QUIET_MS`), so a long draft is a write or two, not one per pause. Sent or discarded, it goes from both. Drafts written in Gmail itself don't appear in Mild.
- **Schedule send** offers Gmail's times or a picked one. The mailbox's pass sends it first when it comes due. Opening it leaves the time alone. Editing cancels it. The pass checks the draft again after fetching files. An edit that arrives after the send has started stays as a new draft. If it was deleted from Gmail's Drafts, it goes unsent; if it can't go (Inbox off, sending not allowed, its message gone), it becomes a draft again and says why.

## Turning it on

Inbox is off by default. Settings, and the Inbox screen while off, offer it, first asking how far back to keep: a year, three years or everything, each with roughly how many messages, the storage and how long the copy takes. Widening copies more; narrowing asks first and deletes text outside the new window. Turning it off deletes everything kept for it. Turning it on doesn't ask for `gmail.send`; the composer asks when it needs to.

## Data

| | Where | While |
| --- | --- | --- |
| What's in the inbox and unread | `messages.label_ids`, kept current from Gmail's history | always |
| Whether Mild may send | `mailboxes.can_send`, from each sign-in's scopes; `/auth/login?grant=send&mailbox=…` asks | until a sign-in without it |
| The person's mail | a `messages` row each, text and HTML sealed in `mail_bodies`: everything in the window, and whatever is in the inbox | Inbox is on; turning it off deletes `mail_bodies` and `mail_copies` in the same write |
| Mail the person sent | recorded as decided, so it's never triaged | Inbox is on |

Three things fill it, each under a lock on the person's preferences, so turning Inbox off waits for a write under way and nothing lands after it (`src/store/kept.ts`):

- **The copy** (`src/work/copy.ts`): lists the mailbox newest first and reads each unrecorded message whole once (60 units), recorded as decided. Safe to repeat. One run per mailbox, each under its own quota. Mail after Inbox was turned on is sync's.
- **Sync, wider:** while Inbox is on, new mail outside the inbox and mail the person sent are read whole and recorded too, but not mail from before the window, which history names when it's changed in bulk. New inbox mail is read whole once instead of headers then text.
- **The pass** fills in text for recorded inbox mail that has none, from `read_bodies` before Gmail.

Text is kept up to 200,000 characters (`MAX_MAIL_CHARS`); the model reads it from here. No list or conversation reads Gmail.

### The reader's presses

Archive, Spam, Read and Unread (`POST /api/mail/change`) go through the executor like any change, only for mail in the inbox, and act whether Mild is on or not, since they're the person's own.

- **Archive and Spam agree with the row's label only where it does what was pressed** (David, 2026-12-22). Then the label is recorded as the person's answer, and Mild carries out its own action instead, so the mail gets its Gmail label and digest. Any other label, Leave in inbox too, isn't recorded: the row shows its label only when pointed at, and never on a phone, so the press could confirm a wrong guess nobody saw.
- **Block** gives each sender the Blocked standing and marks the conversation spam, with one Undo. If the sender's own rule says more, the rule dialog opens instead.
- Spam here isn't refused for people the person wrote to, since it's their own word.
- **Mute** (Shift+M; in the reader, its phone presses, and for selected rows) archives the conversation and records it in `muted_threads`, recording no label, since it says nothing of what the mail is. Gmail's API can't mute, so Mild does it: each later reply is archived as it arrives, Mild on or off ([architecture.md](architecture.md#how-a-message-is-decided)). It isn't muted in Gmail itself, so a reply sits in Gmail's inbox until the next pass. Unmute in the reader (`POST /api/mail/unmute`) leaves what was archived where it is, as Gmail's does.
- The page sends presses through its outbox ([sync.md](sync.md#in-the-browser)): shown at once, held while the toast shows, so Undo sends nothing.
