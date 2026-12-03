# Secrets

With a key set, Mild encrypts everything that would let someone act as you, and the mail it holds:

- **In the home directory:** `google-client.json` (your Google OAuth client) and `dashboard-key` (signs sessions; `MILD_SESSION_SECRET` replaces it on hosts that keep no files).
- **Each person's sign-ins** (`credentials`): Gmail refresh tokens and model sign-ins.
- **Mail:** text and HTML Mild holds, every record's headers, the address book, drafts, and files waiting to be sent. Inbox's search index sits beside the text as a keyed Bloom filter, not encrypted ([security.md](security.md#the-search-index)).
- **Anything that names a sender:** rule and proposal conditions, rule names, Gmail filters, a change's details, a decision's reason, and what a person tells the models. These are found by keyed hash ([security.md](security.md)).

Labels, conditions in your own words, and what was decided and done are not encrypted.

The key belongs in the environment, not the home's `.env`: a key beside what it protects protects nothing. It guards a copied home or backup, not someone who can read the running process's environment.

## Setting a key

`mild init` generates one and writes it as `MILD_KEY` to `.env` in the directory you ran it from, before storing any credential. If it can't write there (Docker), it prints the key for you to set.

To make one yourself: `openssl rand -base64 32`, then set `MILD_KEY` in the environment or a `.env`. Mild reads the home's `.env`, then the one where it started; a variable already set wins. With Docker, set it on the container.

At the next `mild run` (or Vercel deploy), everything stored plain is encrypted. Without a key Mild still runs, stores these plain (files owner-only), and says so.

## Rotating

1. Put the new key in `MILD_KEY` and the old one in `MILD_OLD_KEYS` (comma-separated for several).
2. Start `mild run`, or redeploy. Everything is re-encrypted and re-hashed.
3. Remove `MILD_OLD_KEYS`.

Each value names the key that sealed it (the `2cac0b47` in `sift-secret:v1:2cac0b47:…`).

## If the key was exposed

Rotating is enough only if nobody with the key could also read what it protects. If a copy of the home or a backup may be out too, replace each secret at its source:

| What | Do |
| --- | --- |
| Gmail access | In each Google Account, remove Mild under third-party apps, then sign in again. |
| The Google client | Reset its secret in Google Cloud Console, then `mild init` with the new JSON, or set it on Vercel. |
| Model keys and sign-ins | Revoke at the provider, then sign in again in Settings. |
| Dashboard sessions | Delete `dashboard-key` or set a new `MILD_SESSION_SECRET`. Everyone is signed out. |

Then rotate the key.

## Losing the key

Mild refuses to start (on Vercel, the deploy fails) and names what it can't open. If `mild init` made the key, check you started Mild from the directory whose `.env` holds it. Otherwise nothing the key sealed can be recovered.

| Lost | Then |
| --- | --- |
| `google-client.json` | Delete it and run `mild init` again. |
| `dashboard-key` | Delete it; everyone is signed out. |

Mild won't start while any row the key sealed is in a database, and there's no way yet to drop only those rows (TODO.md).

## How

AES-256-GCM from `node:crypto`, with the key derived from `MILD_KEY` by scrypt (a passphrase works; random is better). Two more keys per person come from it by HKDF: one for the keyed hash (`sift-hash:v1`), one for the search index (`sift-search:v1`). Each value is authenticated with what it's for (a file's name; a row's person, kind and key; a message part), so one account's token can't be moved into another's place. Without a key a value is stored marked plain, so a subject written to look encrypted isn't taken for one.

Code: `src/secrets.ts`, `src/store/credentials.ts` (sign-ins), `src/store/content.ts` (mail).
