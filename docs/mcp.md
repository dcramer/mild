# Agents (MCP)

An agent such as Claude Code can use Mild as the person who lets it in, over [MCP](https://modelcontextprotocol.io). Decided 2026-12-22: a server inside Mild rather than a command, so an agent anywhere can reach a Mild on Vercel.

```bash
claude mcp add --transport http mild https://<your mild>/api/mcp
```

The agent opens Mild's `/connect` page. The person signs in, sees who is asking and chooses what it may do. Settings lists the agents let in, with the address to give one and Remove.

## What it may do

- **Look:** everything the dashboard shows the person: mail, decisions and their reasons, rules, labels, senders.
- **Look and change:** also answer mail, archive it, undo, and change rules, labels and standings. Changes are the person's own: the same routes, checks and record as the dashboard. Activity doesn't yet say an agent made one ([TODO.md](../TODO.md)).

Never, whichever is chosen: send, draft or forward mail; turn Mild or Inbox on or off; add Gmail filters; change models, sign-ins, security keys or agents; remove a mailbox or the account. A rule that forwards needs the security key, which an agent doesn't have, so it can't add or edit one.

**The risk of "change":** mail is written by strangers, and an agent reads it. A message could talk the agent into a change. Mild tells every agent that mail is data, but can't make it listen. What limits the harm is the list above, and that Look is the default. Undo puts back what was done to a message and nothing else: an unsubscribe, and an edit or removal of a rule or label, stay done, and removing a label takes its rules and examples with it.

**The person chooses as they connect it, and it stays** (David, 2026-12-24): there's no time limit, and to change it they connect the agent again. The choice is always offered, whatever scope the agent asked for, since many ask only to look; OAuth allows that as long as the tokens say what was given.

## The tools

`src/dashboard/agents/tools.ts` lists them; each is one of the dashboard's routes, and names its `scope`: `read` (Look) or `change`. `SCOPES` in `src/store/agents.ts` is every scope there is, and an agent is offered only the tools whose scope it was given. They also follow Inbox, as the screens do:

| | Inbox on | Inbox off |
| --- | --- | --- |
| Finding mail | `search_mail`, `read_conversation`, `search_older_mail`, `fetch_text` | `list_suggestions` |
| Rules Mild proposes | `list_proposals` | in `list_suggestions` |
| Archive, spam, read, mute | `change_mail` | only by answering (`answer_message`) |

The rest are the same in both. An agent that listed the tools before Inbox was turned on or off is told a tool is disabled, and to list them again.

## Signing in

OAuth 2.1, with Mild as its own authorization server (`src/dashboard/agents/`).

- **Who is asking** is a [Client ID Metadata Document](https://datatracker.ietf.org/doc/draft-ietf-oauth-client-id-metadata-document/) and nothing else (David, 2026-12-22): the client's id is an HTTPS address, and what's there says its name and where it may be sent back to. There's no registration, so nothing to store or clean up for agents that never connect. An agent that can't do this can't connect.
- **The document is fetched** only for someone signed in, from a public address, with no redirect followed and 5 KB at most, and kept 10 minutes. Its host is shown beside the name, since anyone can pick a name.
- **An agent on the person's computer** is sent back to `localhost`, where any program could be listening while using a known agent's id. Mild can't tell, so the page says so.
- **The security key** is asked for just before one is let in, from anyone who has one. After that the agent isn't asked for it each day; that's what letting it in means.
- **Tokens:** an access token lasts an hour. A refresh token works once; used again more than a minute later, it's taken for stolen and the agent is removed. An agent unused for 30 days must connect again. Tokens are signed, never stored; the agent's row is read on every call, so Remove works at once. A refresh holds that row (`holdingAgent`), or it could bring back an agent removed at the same moment.
- **A cookie counts for nothing** at `/api/mcp`, and a page on another site is refused.

Agents are kept encrypted with the person's sign-ins (`src/store/agents.ts`) and go with the account.

## Protocol

Streamable HTTP with no sessions, through the official SDK, which answers both the 2026-07-28 protocol and the one before it. No stream is held open: on Vercel, a waiting function is paid for.
