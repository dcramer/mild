# Dashboard

`mild run` serves it and prints its addresses. It's where Mild is watched, taught and managed.

## Reaching it

- `http://localhost:8787` on the machine running Mild.
- `https://<machine>.<tailnet>.ts.net` from your other devices, once `tailscale serve --bg 8787` is on.

A plain `http://hostname:8787` shows the page but can't sign you in: Google only returns a browser to `localhost` or HTTPS.

Signing in with Google connects a Gmail account; only someone signed in as a connected account sees anything. Add more accounts from Settings. Who can sign in is up to your Google client: its test users, or anyone once published.

## Screens

- **Setting up** replaces every screen until a model is connected and each mailbox has a label: connect a model, say what you want, keep the labels that fit, and optionally have Mild go through your newest 300 inbox messages for you to answer.
- **For review** is home while Inbox is off: rules Mild proposes, then one row per message with the label Mild would give and an Agree press. A sender's mail with the same label folds into one row. Open a row to read the mail and see what Mild knows about the sender. Each message you answer is kept as an example.
- **Inbox** replaces For review while it's on ([inbox.md](inbox.md)): your conversations with what Mild thinks each is, and Archive, Spam, Block and read/unread.
- **Contacts:** everyone who mails you, with what Mild does with their next mail, their standing (Trusted, Unwanted, Blocked) and how much they send. A sender's page has their rules, one-press standings, the names they write under, and their mail. People you've written to who never wrote back aren't listed: Mild doesn't keep who you write to.
- **Activity:** time saved, which labels it came from, lists unsubscribed from, then everything Mild changed or decided, with Undo and each message's full history.
- **Labels:** what mail can be and what Mild does with each. Add by describing the mail to the model, or by hand.
- **Rules:** what mail is or what to do with it, without a model. Describe one and the model fills in the form for you to check, or fill it yourself. A rule that asks about what Mild saw in a message ("is a reply") can't be a Gmail filter.
- **Settings:** Mild on (changes Gmail) or off (only suggests), the model and its cost, connected accounts and your primary one, going through the existing inbox, and the agents you let in ([mcp.md](mcp.md)). Removing a mailbox or deleting your account asks you to type the address, revokes Mild's Google access and deletes what it recorded. Your last mailbox can't be removed on its own.

**Time saved** counts 10 seconds for each message Mild took out of the inbox that stayed out: not what was undone, answered by you, or opened anyway. A digest puts one message back, so it's subtracted.

A sender's name anywhere links to their page. An icon after it says whether this is their first message (yellow), someone you write to, or someone who writes often and you never answer.

## What Mild leaves in Gmail

Mail Mild acts on gets the Gmail label of its label (`mild/newsletters`), nothing else; what Mild did is in Activity. Mail it couldn't place stays as it was, or gets the label the model guessed. Removing a mailbox leaves these labels and any filters Mild wrote; delete the filters in Gmail if you don't want them.

## Working on the page

The page is React in `web/`, styled with Tailwind and Mild's design system ([design.md](design.md), every part at `/system`). Next.js builds and serves it; `app/` holds the routes.

- `mild run` rebuilds it when its sources are newer than the build; `pnpm build:web` does it by hand.
- `pnpm dev` runs `next dev`, reloading the page and server as code changes. Give it `--home <scratch>`.
- Every screen is drawn once at build for everyone; the page fills in from the device and `/api/` (docs/sync.md). A hydration mismatch shows only in the browser console, which every `pnpm e2e` test fails on.

Why it's built this way: [architecture.md](architecture.md#dashboard).
