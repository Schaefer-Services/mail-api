# Mail-API

Strict HTTP API for letting an AI agent read and move emails from an IMAP
mailbox. No delete, no send, no batch operations — by design.

## Features

- **Single-Lock model** – only one mail is locked at a time. `/next` returns
  the currently locked mail (409 Conflict) until it is moved or skipped.
- **Min-age filter** – mails newer than `MIN_AGE_HOURS` (default 10) are not
  served, so the agent never sees fresh incoming mail before the human does.
- **Skip = Block** – skipped mails are flagged and held until released in the
  admin UI. They never silently reappear.
- **Folder whitelist** – move targets must start with `AI.`.
- **Max 30 subfolders** – `POST /folders` refuses beyond that.
- **No destructive operations** – no DELETE, no SEND. Restructure requests
  (rename/merge/delete) require admin approval.
- **Full audit log** – every action recorded in SQLite.
- **Self-describing** – `GET /` returns a full HTML guide, no extra docs needed.

## Stack

- Node.js 22 LTS
- TypeScript 5
- Fastify 5
- imapflow (direct IMAP, no CLI detour)
- better-sqlite3
- HTMX for admin UI
- systemd + nginx (Let's Encrypt) for deployment

## Quick start

```bash
cp .env.example .env
# edit .env and fill in real values

npm install
npm run build
npm start
```

The server listens on `127.0.0.1:12700` by default. Put nginx in front for
TLS termination.

## Endpoints

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | / | none | Self-describing HTML guide |
| GET | /health | none | Liveness |
| GET | /next | Bearer | Lock & fetch next eligible mail |
| GET | /current | Bearer | Re-fetch currently locked mail |
| GET | /current/attachments/:index | Bearer | Stream attachment |
| POST | /move | Bearer | Move current mail, release lock |
| POST | /skip | Bearer | Skip & block current mail |
| GET | /folders | Bearer | List AI.* folders |
| POST | /folders | Bearer | Create new AI.* subfolder |
| POST | /restructure-request | Bearer | Request rename/merge/delete |
| GET | /audit | Bearer | Audit log |
| /admin/* | Cookie | Admin UI |

## Deployment

See `docs/API.md` for full deployment instructions, including systemd unit
and nginx config templates (in `docs/`).

## License

Private project of Michael Schäfer.
