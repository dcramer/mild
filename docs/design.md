# Design system

The dashboard is built from one small set of parts in `web/src/system/`. Every part, in every state, is on the specimen page at `/system` (no sign-in, made-up data only). Each part's doc comment says when to use it; that's the line the specimen page shows.

![The specimen page](images/design-system.png)

## The look

A proof sheet on a dark desk: ink on charcoal, one highlighter, hard edges. Calm. Weight and size do the work.

- **Dark only.**
- **Two colours mean something.** Yellow (`highlight`) means "look here": the name, the headline figure, what waits on the reader, a search match. Red (`destructive`) means a failure, or deleting something for good (`DeleteButton`). Everything else is ink at some strength. The one exception is a mailbox's icon (`MailboxIcon`), in its domain's colours.
- **Little chrome.** Only what floats (panel, dialog, menu, toast) and the frame have a surface. On a desktop the frame (`--rail`) is the sections down the left and, across the top, what stays put as the page scrolls: a list's search or its page's action, and over an open message the search with the reader's bar under it. It stays lit while a search dims the page, all but the reader's bar, which is out of reach then. The search is filled (`--field`), so it's found at a glance. A sheet is a group of settings set apart by a thin frame; inside it, space separates things before lines do. Controls are filled, not outlined.
- **Ink at three strengths:** `--foreground` for what a thing says, `--supporting` for what supports it, `--faint` for what only places it (a time, an address, a count).
- **Lines are ink, thinned:** `--frame` for a sheet's edge, `--rule` between rows. Conversations use a fainter solid line (`--mail-rule`) so consecutive unread rows stay distinct.
- **What floats is lighter than the page**, and what it covers is dimmed (`--scrim`).
- **One shadow,** `--edge`: hard, offset down and right, on sheets and what floats. Buttons have none.
- **One word for each thing,** kept in `web/src/lib/words.ts`: the actions (Keep, Archive, Digest, Spam, Block, Leave in inbox, Unlabelled), where a decision got to, how a sender is known. An action is shown alone ("Archive", never "Archive + unsubscribe"). A verdict is the action then the label: "**Archive** as Marketing". Never write one of these words in a view.
- **Say what the reader can use.** Model names, tokens, cost per message and confidence belong in a message's history, not a row.
- **Small, even corners** (`--corner`, 3px) on anything pressed or typed in. Surfaces are square.
- **Type by role.** Karla for reading. Hanken Grotesk bold for what's named or counted, tracked tight. IBM Plex Mono for what's typed or pasted. Bricolage Grotesque for the wordmark alone. Sizes: 16px text, 14px supporting, 17px an opened message, 12px keycaps, 11px column heads (the only thing under 12px). A size typed by eye (`text-[13px]`) fails the test.
- **One control height,** `--control` (32px), so buttons, selects and inputs line up. Somewhere to type is outlined (a desktop's search only while typed in, its fill being enough on the frame); anything pressed is filled. A disabled button is an outline.
- **As wide as the window.** Only a page with one thing on it centres a column.
- No app bar, gradients, pills or decorative icons. The one decoration is a doodle where a screen has nothing else to show ([brand.md](brand.md)).

Tokens and role classes are in `web/src/index.css`.

## Parts

**Presses and controls**

| Part | Use |
| --- | --- |
| `Button` | `mark`: what the screen waits on, one per screen, never down a list. `ink`: finishes a dialog or form. `plain`: a page's own action. `quiet`: repeated down a list, and ways out. `bare`: an icon press in `RowPresses`. `Finish`: the `ink` press ⌘↵ presses. |
| `DeleteButton` | Every press that deletes for good. Opens a dialog that says what else goes; deleting a mailbox or the account asks for the address typed. |
| `ConfirmButton`, `Ask` | A press that's hard to take back but deletes nothing (turning Mild on). Asks in place. |
| `Select`, `Input`, `AddressInput`, `TextArea`, `Check` | Controls. `Select` is for a short list. `AddressInput` is for one address, suggested as it is typed like the composer's. Wherever people are suggested (these, `Recipients`, names in `DraftText`, the search) uses `usePeopleFound` and `Person` (`people-list.tsx`), and every address box `usePick` for its keys. |
| `ChoiceGroup` | A few choices seen at once; with `notes`, rows with a line each (a model and its cost). |
| `Field`, `Form`, `FieldGroup` | A form is fields then what finishes it. `FieldGroup` splits a long form into named parts. |

**The frame**

| Part | Use |
| --- | --- |
| `Rail` | The sections down the left on a desktop (from `md`: 48rem wide and 30rem tall). Icons named in tooltips; Mild's status line and the account menu at the foot. |
| `Masthead`, `BarSlot`, `TabBar` | On a phone: the top bar (with the list's search) and the sections along the bottom. |
| `MailboxSwitch` | Which mailbox every list shows; kept in the browser. On a desktop, the first group of the account menu. |
| `Checked` | When Mild last looked at Gmail; pressed to look now. Yellow once later than it ever is when well (`LATE_MS`). |
| `Notice`, `Notices` | A state of Mild true on every screen: unreachable, or a sign-in expiring. |
| `PageHeader` | The top of a page about one thing (a sender, a domain). No count beside the title, no sentence explaining the page. |
| `Section` | A part of a page under its heading, with at most one action. |
| `LoadingBar`, `Reserve` | A line along the top while waiting (after 200ms). `Reserve` holds room for late content so nothing below moves. |

**Lists**

| Part | Use |
| --- | --- |
| `ListPage`, `ListView`, `FilterGroup` | How every screen shows many of one thing: one bar with search and Filters, pinned to the top on a desktop, then optional `intro`, then rows. Search and filters live in the address. A search that looks further than the list (Inbox, Sent, Archive, Spam) opens over it: give `found`, and the page dims while the results sit on a sheet that says how many and where, until it's closed (the rail stays lit and in reach). One that only narrows the list does so in place. `view` is for whole alternative lists. Selected rows put their presses in the search's place. |
| `Table`, `Heads`, `Tr`, `Th`, `Td`, `TrGroup`, `Sub`, `OnPhone`, `RowActions`, `RowPresses`, `RowCheck` | The only way to show a list. Unread mail has a faint tint. Hover and selection are stronger, keyboard focus strongest. `RowPresses` shows the time and, on hover, icon presses with the label (`lead`) first. `RowCheck` is a check alone, pressed anywhere from the row's edge to the next cell's text. `dense` makes one-line rows (Inbox). Every table has `Heads`. `TrGroup` heads a run of rows (a day). |
| `Pager`, `More` | Newer/Older under a long list (page in the address); `More` loads the next page on scroll. |
| `Empty`, `Loading`, `Blank` | An empty list says what would fill it; `Empty art` is a doodle, only where empty is good news. `Loading` draws a row's real cells with `Blank`s. |
| `Swipe`, `PullToRefresh` | On a phone: swipe a row to Archive or Label (never anything that acts on a sender); pull a list down to check Gmail. |

**Mail and answers**

| Part | Use |
| --- | --- |
| `AnswerPicker` | Saying what a message is: Leave in inbox first, likely labels with meters, the rest, then Add a label… and Make a rule…, and a check to agree. Sent when its toast goes, except in Inbox. |
| `LabelPick`, `LabelSheet` | Changing a label in place on a row or in the reader; on a phone, a sheet. |
| `Meter` | How sure Mild is, in three steps. Full only for what Mild does by itself while on. |
| `Does` | An action's icon and word. Unlabelled is quiet ink, not yellow: it's a question, not a fault. |
| `LabelName`, `LabelChip` | A label named, the same everywhere. |
| `Reader`, `ReaderBar`, `ReaderSearch` | A message, in the list's place; Back returns to the list as it was. The bar is icons named with their keys, and stays at the top as the mail scrolls, under the search of the list it came from, in the place the list has it. On a phone, its presses move to a `ThumbBar`. |
| `MessageStack`, `MessageHead` | A conversation, laid out as Gmail does: open or folded messages, "N more" past five. |
| `MailFrame`, `Quoted` | A message's own HTML, as tall as the message, quoted history folded. Runs nothing of the mail's and loads nothing remote. |
| `Presses` | A few presses on one line, each with its key; `more` adds a ▾ menu. |
| `ReplyBox`, `DraftKind`, `DraftLines`, `DraftLine`, `AddLines`, `DraftText`, `Recipients`, `AttachButton`, `DraftFiles`, `Trimmed`, `DraftSignature`, `DiscardButton`, `DraftWord`, `DraftBlocked` | The composer's parts ([inbox.md](inbox.md#the-composer)). `DiscardButton` isn't a `DeleteButton`: its toast has Undo. A reply box starts at the message text (`--past-avatar`); its lines share one grid, names as wide as the widest shown, so To reads like a message head. |

**Layers and messages to the reader**

| Part | Use |
| --- | --- |
| `Panel` | One item from a list, slid in from the right, with previous and next. Its actions sit in a footer, delete at the right. Settings and a new message are panels. `fill` lets a part take the height left (a new message's text, which then grows past it and the panel scrolls). |
| `Dialog` | A form or a question, centred. Shares its layer with `Panel`. |
| `Popover` | A note to glance at behind a quiet press (the reader's Why); a sheet on a phone. |
| `Menu`, `Avatar` | A few things behind one button. An avatar is an initial, never a picture: the page loads nothing from another origin. |
| `Toaster`, `useToast` | What a press did. Undo is the one highlighted thing on it; offer it only where the change can really be taken back, or hold the change until the toast goes (`onGone`). Gone after 5 seconds (8 with a press); a failure is red and stays. Never for an instruction to follow later. |
| `Callout` | What the reader must know before the page makes sense (Mild is off). One per page; the one place a page explains its rows. |
| `Note` | Said about the whole page, outside the flow. |
| `Failure` | A press that just failed, or a page that couldn't load, in the error's words. Never for what Mild does by itself. |
| `Tooltip`, `HoverCard`, `Hint` | Extra words on hover. **Never on a touch screen**, so they only add; nothing gets a `title`. `Hint` is a small icon after a name (`ContactHint`: how you know a sender). |

**Figures and text**

| Part | Use |
| --- | --- |
| `Figures`, `Figure`, `Spark`, `StackedBars`, `Swatch`, `Share` | Headline numbers; a trend line under them; counts over time; a series' colour; a row's share of a whole. |
| `Facts`, `Fact`, `Timeline`, `TimelineEvent` | What's known about one thing; what happened to it, oldest first. |
| `Sheet`, `SettingRow`, `SettingsGroup` | Settings, framed. Not for lists. |
| `Highlight`, `Marked`, `Look` | A stroke of highlighter; a search match; a yellow word in a line. |
| `TextLink`, `Code`, `Kbd`, `Copyable`, `CopiesAddress`, `Disclosure`, `SomeOf` | A link; something typed; a keycap; a value to copy; an address said once with a copy press after it (a sender's page, the reader, a card; never down a list); something folded away; "the first three and 38 more". |

**Pages outside the dashboard**

| Part | Use |
| --- | --- |
| `Splash` | The sign-in page: the name, one line, the one `mark` button. Also the page while Mild can't say who's signed in. |
| `Entry` | When sign-in can't start here: what's needed and where to go. |
| `Onboarding` | Setting up: steps above the title, one line of why, one `mark` button. |
| `Document`, `Clause`, `FinePrint`, `PageFoot` | The terms, privacy and security pages, only on a Mild run as a service (`Cloud`). |
| `Wordmark`, `Emblem`, `Rope` | The name; the app icon; the doodle. |

`web/src/components/` holds Mild's own pieces built from these. `SenderLink` and `DomainLink` are how a sender or domain is named anywhere: a link to their page, with a card on hover. `SenderCell` is the first cell of every row of mail or senders. `Verdict` says what Mild does and as which label.

## Narrow screens

Every part has an answer for a phone before it's added.

- **A row keeps only what identifies it.** Figures, dates and anything that can't be taken back go to the panel it opens, so a thumb can't remove something by brushing a row. Mail rows are the exception: three lines as in a mail app, sender and time, subject, preview; newest first under Today, Yesterday, This week, Last week and each month (search results have no such heads).
- **The masthead** holds the menu button and the list's search, hides on scroll down and returns on scroll up. The menu slides in from the left with the sections, Mild's status line, the account and the mailbox switch.
- **The tab bar** has the sections and Compose in the middle (Labels is in the menu). It's hidden while a message or search is open.
- **Tooltips, hover cards and chart hovers** aren't shown.
- **Panels and dialogs** cover the screen; a popover is a sheet from the bottom.
- **The reader** has no masthead: its bar on top, presses along the bottom under the thumb.
- **Search** replaces the menu with Back, and what it finds fills the screen on the lighter surface. Only the filter button opens the filters, so the first result stays in reach. Holding a row selects it.
- **Tables** drop `phone="hide"` columns into an `OnPhone` line under the first.
- **Anything pressed is at least 44px** on a touch screen.
- **The installed app** reaches under the status bar; parts that meet a screen edge pad by `--safe-top` and the rest.
- **Back** closes the menu, a dialog, Settings and a new message.
- **The document never scrolls; the screen beside the rail does** (`scroller`, `web/src/lib/scroller.ts`). After its keyboard closes, iOS can leave the visible area short until the app is rotated or quit, and then draws what is fixed or sticky over a scrolled document too high, the tab bar mid-screen and taps landing on the wrong thing. Over a document that hasn't scrolled it draws them right. Read and set the scroll through `scroller()`; Back to a screen returns to where it was (`web/src/lib/place.ts`).
- **The page never scrolls sideways.** Long addresses break anywhere. A double tap doesn't zoom. `e2e/phone.spec.ts` checks every screen with very long addresses.

## Whatever can be pressed shows the pointer

Anything pressable takes `cursor-pointer`, except while disabled. Nothing else does.

## Keys

A control asks for its key and draws its own keycap (`shortcut` on a `Button`, `useShortcut` elsewhere), so a key that's shown always works. Never bind a key with a listener of your own.

- **Keys are Gmail's:** J/K, Enter or O, Esc, /, Z (undo), ? (every key); in Inbox X, Shift+E, Shift+I, Shift+U; in its reader R, A, F. C writes new mail with Inbox on.
- **A key that changes mail or what Mild does needs Shift** (Shift+E archive, Shift+B block, Shift+D dismiss; `!` is shifted already), so a stray press changes nothing.
- **⌘ (Ctrl) chords work while typing**; plain keys never do. ⌘↵ sends.
- **Arrows work too:** ↓/↑ move down a list; in the reader ←/→ step, ↑/↓ scroll.
- **Keys are only for working through a list:** For review, Inbox, Activity and the reader. No other list, form or step gets them.
- **A keycap is drawn only where pressing that control is the work.** An icon alone says its key on hover. Row checks and row presses draw none.
- **What floats is a layer:** with a panel or dialog open, the page under it hears nothing but `?`.
- **Nothing happens while typing in a field.** A panel takes focus itself, so Enter presses nothing until the reader moves.
- **No hints on a touch screen**; keys and hints can be turned off in Settings (kept in the browser).

## Nothing moves after it is drawn

What arrives must not push what's already there. `e2e/page.spec.ts` fails on any layout shift when a screen is opened again (Contacts, Activity and a first visit still shift; TODO.md).

- A header that will have a status line holds its room (`meta={null}`).
- A page's action is shown from the start, disabled until it works.
- Anything above content whose height depends on data goes in a `Reserve`.
- A list's rows may grow downward. While loading, `Loading` shows rows, not lines.

## Adding to it

- A page about one thing starts with a `PageHeader`; a list screen is a `ListPage` holding a `ListView`. Don't build a heading, search or filters by hand.
- A route in `app/` lays out a screen as server components; what holds state, reads the browser or loads data is a client component. Nothing only the browser knows is read in the first draw.
- A list is a `Table`. There are no cards.
- What a press did is a toast. An error that stops a form goes under it; a failure that stops a page is a `Note`.
- Adding opens a `Dialog`; changing one item opens its `Panel`, the same panel everywhere. A message opens the `Reader`.
- If a screen needs something the parts can't do, add or extend a part, with its states (hover, focus, pressed, disabled, busy, empty, failed) and its phone layout, and put it on the specimen page in the same change.
- No inline styles, fills, frames, corners, shadows or colours outside `web/src/system/`. A missing value is a missing token. A part's inline `style` is only for a value computed from data.
- Only `web/src/system/` imports Base UI, so the library can change without a screen changing.
- `tests/conventions/design-system.test.ts` enforces all of this and names the file and line.

### Motion

- **Short:** 80 to 150ms for a press or a dialog. A sheet 200ms; the reader slides in 240ms and out 220ms (`moveReader`), only on a press in the page, since Safari slides its own Back.
- **Named:** every duration and curve is a `--motion-…` or `--ease-…` in `web/src/index.css`; scripts read them with `motionMs`.
- **Cheap:** only transforms, opacity and colours move. A swiped-away row giving back its height is the one exception.
- **Only parts move.** A page moves as a whole only through `moveReader` (the browser's view transition, not React's `<ViewTransition>`, which only animates React transitions).
- **Reduced motion** is one rule at the end of `index.css`.
- **A press draws first and works after the paint** (`afterPaint`). A plain timeout can run before the paint.
- **Motion follows a press.** A layer opened by the address on load is just there. Never draw a placeholder layer and swap it for the real one.
