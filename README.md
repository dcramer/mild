# Mild

Mild helps you manage a Gmail inbox from a machine you own.

- **Labels.** Say what you want from your inbox, a model suggests labels, and you keep the ones that fit. Each label moves its mail out of your way: archive, spam, block the sender.
- **Leave in inbox.** Mail no label fits stays where it is.
- **Rules** say what mail is or what to do with it, without the model. When you keep treating one sender's mail differently from its label, Mild proposes a rule.

It suggests before it acts: every decision shows in a dashboard for you to correct, and until you turn Mild on it changes Gmail only for mail you answer there. It never deletes mail, and sends only what you write and press Send on. A change can be undone; an unsubscribe can't.

**Status: early.** In use on one real inbox, not yet turned on. Open work is in [TODO.md](TODO.md).

![For review](docs/images/suggestions.png)

## Set up

Needs Node 26 and pnpm.

```bash
pnpm install
pnpm mild init
```

`init` walks through three steps; run it again to change any:

1. **An encryption key**, saved as `MILD_KEY` in `.env` where you ran `init`, not in Mild's home, so a copy of the home doesn't carry its key. Start Mild from that directory.
2. **Where Mild runs:** this machine, or a server. Google signs in only at `localhost` or HTTPS, so on a server `init` turns on `tailscale serve`.
3. **Your own Google OAuth client**, so nobody sits between Mild and your mail. `init` links each Google Cloud page with the values to enter.

Everything else is in `~/.config/mild` ([docs/cli.md](docs/cli.md#files)). There's no database server to run.

```bash
pnpm mild run
```

Open the address it prints and sign in with Google. The dashboard walks you through the rest: connect a model (ChatGPT or an API key), say what you want, pick labels, and optionally answer some recent mail. Mild reads nothing from Gmail until you have a label.

It also runs in a container ([docs/docker.md](docs/docker.md)) and on Vercel ([docs/vercel.md](docs/vercel.md)).

## More

- [docs/dashboard.md](docs/dashboard.md): what each screen is for, what Mild leaves in Gmail, and working on the page.
- [docs/cli.md](docs/cli.md): the commands, their options, and the files Mild keeps.
- [docs/mcp.md](docs/mcp.md): letting an agent such as Claude use Mild.
- [docs/deploy.md](docs/deploy.md): upgrading, backing up and restoring.
- [docs/secrets.md](docs/secrets.md): the encryption key, and replacing it.
- [docs/security.md](docs/security.md): how one person's mail is kept from anyone else.
- [docs/architecture.md](docs/architecture.md): how it decides, and why it is built this way.
- [docs/runtime.md](docs/runtime.md): how one codebase runs as one process or as functions.
- [AGENTS.md](AGENTS.md): the rules for changing it. `pnpm check` is the gate.
