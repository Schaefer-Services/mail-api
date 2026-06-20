# Mail-API

Strict HTTP API for letting an AI agent read **one** email at a time and move it to an `AI.*` folder. No delete, no send, no batch operations — by design.

**Live:** https://mail-api.schaefer.zone

---

## Quick usage

### 1. Get the next eligible mail

```bash
curl -H "Authorization: Bearer $TOKEN" \
     https://mail-api.schaefer.zone/next
```

Returns the **full mail** (headers + body + attachment list) of the newest mail in `INBOX` that is older than 10 hours and not blocked. The mail gets **locked**.

If a mail is already locked (from a previous call), returns `409 Conflict` with that same mail again. `/next` will not give you a new mail until you `/move` or `/skip` the current one.

### 2. Move the mail (releases the lock)

```bash
curl -X POST -H "Authorization: Bearer $TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"to":"AI.Aufbewahren.Kaeufe"}' \
     https://mail-api.schaefer.zone/move
```

Target must start with `AI.`. Only `AI.*` folders are valid destinations.

### 3. Skip the mail (also releases the lock — but blocks the mail)

Use when you cannot confidently classify the mail. The mail is **flagged and held** until released by a human in the admin UI. It will not reappear in `/next` until then.

```bash
curl -X POST -H "Authorization: Bearer $TOKEN" \
     -H "Content-Type: application/json" \
     -d '{
       "reason": "Mail contains a password reset link — cannot judge if phishing.",
       "category": "uncertain_security",
       "confidence": 0.3
     }' \
     https://mail-api.schaefer.zone/skip
```

Categories: `uncertain_security`, `private_sensitive`, `needs_human`, `spam_suspect`, `other`.

### 4. Get the currently locked mail again

If you crashed or lost context:

```bash
curl -H "Authorization: Bearer $TOKEN" \
     https://mail-api.schaefer.zone/current
```

### 5. Download an attachment of the current mail

```bash
# Index is 0-based, as listed in the "attachments" array of /next or /current
curl -H "Authorization: Bearer $TOKEN" \
     https://mail-api.schaefer.zone/current/attachments/0 \
     -o invoice.pdf
```

### 6. List AI.* folders

```bash
curl -H "Authorization: Bearer $TOKEN" \
     https://mail-api.schaefer.zone/folders
```

### 7. Create a new AI.* subfolder

Refused beyond 30 direct subfolders.

```bash
curl -X POST -H "Authorization: Bearer $TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"name":"AI.Aufbewahren.Newsletter"}' \
     https://mail-api.schaefer.zone/folders
```

### 8. Request a folder restructure

The agent cannot rename/merge/delete folders itself. It submits a request, a human approves it in the admin UI.

```bash
curl -X POST -H "Authorization: Bearer $TOKEN" \
     -H "Content-Type: application/json" \
     -d '{
       "action": "rename",
       "from": "AI.Aufbewahren.Kaeufe",
       "to":   "AI.Aufbewahren.Bestellungen",
       "reason": "Better standard term"
     }' \
     https://mail-api.schaefer.zone/restructure-request
```

`action` can be `rename`, `merge`, or `delete`.

### 9. Inspect the audit log

```bash
curl -H "Authorization: Bearer $TOKEN" \
     "https://mail-api.schaefer.zone/audit?limit=100"
```

Optional `since=<unix-seconds>` to filter by time.

### 10. Browse the self-describing landing page

Open https://mail-api.schaefer.zone/ in a browser. No auth required. Full HTML guide with examples, response schemas and error codes.

### Admin UI

Open https://mail-api.schaefer.zone/admin/login and log in with the admin password. Lets you:

- See the currently locked mail and force-release it if needed
- Review and release / archive blocked mails
- Approve or reject restructure requests
- View the audit log
- Change `MIN_AGE_HOURS`, `MAX_SUBFOLDERS`, `LOCK_TIMEOUT_MIN` at runtime

---

## Behavioural rules (the important stuff)

| Rule | What it means |
|---|---|
| **Single lock** | At most one mail is locked at any time. `/next` returns `409` + the locked mail until you `/move` or `/skip` it. |
| **Min-age filter** | Mails newer than `MIN_AGE_HOURS` (default 10) are not served. The human always sees fresh mail first. |
| **Skip = Block** | Skipped mails are IMAP-flagged and held in SQLite. They do not reappear in `/next` until released in the admin UI. |
| **Target whitelist** | `POST /move` only accepts targets starting with `AI.`. You cannot move mails back to `INBOX` or to `Sent`/`Drafts`/`Trash`. |
| **Max 30 subfolders** | `POST /folders` refuses beyond 30 direct `AI.*` subfolders. |
| **No destructive ops** | No DELETE, no SEND, no REPLY. Restructure (rename/merge/delete of folders) requires admin approval. |
| **Auto-release** | If the agent crashes after `/next` without `/move` or `/skip`, the lock auto-releases after `LOCK_TIMEOUT_MIN` (default 5 min). |
| **Full audit** | Every action is logged in SQLite: `read`, `move`, `skip`, `folder_create`, `restructure_request`, `lock_auto_release`, `admin_action`. |

---

## Response shapes

### `GET /next` → `200 OK`

```json
{
  "uid": 87951,
  "uidvalidity": 1730000000,
  "folder": "INBOX",
  "from": { "name": "GitLab", "addr": "gitlab@mg.gitlab.com" },
  "to":   [{ "name": null, "addr": "michael@schaefer.zone" }],
  "cc":   [],
  "subject": "SessionVault | Successful pipeline for main | 40e21436",
  "date": "2026-06-20T09:37:00.000Z",
  "message_id": "<...@gitlab.com>",
  "in_reply_to": null,
  "headers": { "...": "..." },
  "body": {
    "text": "Plain text body, MIME-decoded",
    "html": "<html>...</html>"
  },
  "attachments": [
    { "filename": "invoice.pdf", "mime": "application/pdf", "size": 124356, "content_id": null }
  ],
  "has_attachment": true,
  "flags": [],
  "locked_at": 1718880000,
  "expires_at": 1718880300
}
```

### `GET /next` → `409 Conflict` (lock already active)

Same shape, wrapped:

```json
{
  "error": "lock_active",
  "message": "Eine Mail ist bereits gelockt. Rufe /current auf oder schließe sie mit /move oder /skip ab.",
  "mail": { ... same as 200 ... }
}
```

### `GET /next` → `404 Not Found`

```json
{ "error": "no_eligible_mail", "message": "Keine berechtigte Mail gefunden." }
```

### `POST /move` → `200 OK`

```json
{ "status": "moved", "uid": 87951, "from": "INBOX", "to": "AI.Aufbewahren.Kaeufe" }
```

### `POST /skip` → `200 OK`

```json
{ "status": "skipped", "uid": 87951, "blocked_until": "admin_release" }
```

---

## Complete endpoint reference

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/` | none | Self-describing HTML guide |
| GET | `/health` | none | Liveness check |
| GET | `/next` | Bearer | Lock & fetch next eligible mail (≥10h old, not blocked) |
| GET | `/current` | Bearer | Re-fetch currently locked mail |
| GET | `/current/attachments/:index` | Bearer | Stream attachment (0-based index) |
| POST | `/move` | Bearer | Move current mail to `AI.*` folder, release lock |
| POST | `/skip` | Bearer | Skip & block current mail, release lock |
| GET | `/folders` | Bearer | List all `AI.*` folders |
| POST | `/folders` | Bearer | Create new `AI.*` subfolder (max 30) |
| POST | `/restructure-request` | Bearer | Request rename/merge/delete (admin-approved) |
| GET | `/audit` | Bearer | Audit log (`?limit=`, `?since=`) |
| — | `/admin/*` | Cookie | Admin UI (dashboard, blocked, restructure, audit, settings) |

---

## Tech stack

- **Runtime:** Node.js 22 LTS
- **Language:** TypeScript 5
- **HTTP:** Fastify 5
- **IMAP:** imapflow (direct IMAP, no `himalaya` CLI detour, IDLE-capable, persistent connection)
- **DB:** better-sqlite3 (single-file SQLite at `data/state.db`)
- **Validation:** zod
- **Logging:** pino (to journald via systemd)
- **Admin UI:** server-rendered HTML + HTMX (no SPA, no build step)
- **Reverse proxy:** nginx with Let's Encrypt (certbot)
- **Process manager:** systemd

---

## Project layout

```
.
├── .env.example                 Template for environment variables
├── .gitignore
├── .gitlab-ci.yml               CI include (existing)
├── README.md                    This file
├── package.json
├── tsconfig.json
├── docs/
│   ├── API.md                   Full deployment & operations documentation
│   ├── ai-mail-api.service      systemd unit template
│   └── nginx.conf               nginx vhost template
├── public/                      Static assets for admin UI (currently empty)
└── src/
    ├── server.ts                Entry point, Fastify bootstrap, hooks, bg job
    ├── db/
    │   ├── index.ts             better-sqlite3 init + schema apply
    │   └── schema.sql           SQLite schema (5 tables)
    ├── lib/
    │   ├── imap.ts              imapflow wrapper: pool, fetch, move, flag, list, create, restructure
    │   ├── lock.ts              Single-row lock table, auto-release
    │   ├── blocked.ts           Blocked mail registry (skip → block)
    │   ├── audit.ts             Append-only audit logger
    │   ├── auth.ts              Bearer token + admin session cookie
    │   └── settings.ts          Runtime-overridable settings (MIN_AGE_HOURS etc.)
    ├── routes/
    │   ├── root.ts              GET /  (self-describing HTML landing page)
    │   ├── health.ts            GET /health
    │   ├── next.ts              GET /next, /current, /current/attachments/:index
    │   ├── move_skip.ts         POST /move, POST /skip
    │   └── folders_restructure_audit.ts   GET/POST /folders, POST /restructure-request, GET /audit
    └── admin/
        └── routes.ts            /admin/* (HTMX-based admin UI)
```

---

## Local development

```bash
cp .env.example .env
# Fill in real values, then:

npm install
npm run dev    # tsx watch (auto-reload)
```

Server listens on `http://127.0.0.1:12700`.

## Build & run

```bash
npm run build   # tsc + copy schema.sql to dist/
npm start       # node dist/server.js
```

## Deployment (summary)

Full instructions in [`docs/API.md`](docs/API.md). In short:

1. Install Node.js 22, nginx, certbot, sqlite3
2. Clone repo, `npm install`, `npm run build`
3. Create `.env` from `.env.example` (set `API_TOKEN`, `ADMIN_PASSWORD`, IMAP creds)
4. Install systemd unit from `docs/ai-mail-api.service`
5. Install nginx vhost from `docs/nginx.conf`
6. `certbot --nginx -d mail-api.your-domain.tld`
7. `systemctl enable --now ai-mail-api`

## Operations

```bash
systemctl status  ai-mail-api
systemctl restart ai-mail-api
journalctl -u ai-mail-api -f         # live logs
sqlite3 data/state.db "SELECT * FROM audit_log ORDER BY ts DESC LIMIT 20;"
```

## License

Private project of Michael Schäfer.
