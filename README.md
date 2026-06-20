# Mail-API

A strict HTTP API for letting an AI agent read and move emails from an IMAP
mailbox. By design: no delete, no send, no batch operations, no flag manipulation.
Just read-one-mail-at-a-time and move-it-to-an-AI-subfolder.

Live: **https://mail-api.schaefer.zone**

---

## Quick start (Usage)

### 1. Authenticate

Every API request (except `GET /` and `GET /health`) requires a Bearer token:

```bash
TOKEN="<your API token>"
curl -H "Authorization: Bearer $TOKEN" https://mail-api.schaefer.zone/health
# {"status":"ok","ts":1781953676}
```

### 2. The basic loop

The API implements a strict single-lock state machine:

```
   ┌─────────────────────────────────────────────────┐
   │ GET /next  ──►  returns ONE mail (oldest, ≥10h) │
   │                 and LOCKS it                     │
   └─────────────┬───────────────────────────────────┘
                 │
       ┌─────────┴─────────┐
       │                   │
   POST /move           POST /skip
   (move to AI.X)       (with reason)
       │                   │
       ▼                   ▼
   lock released       mail BLOCKED until admin release
   next /next          next /next works
   works
```

**Critical rule:** while a mail is locked, calling `GET /next` again returns the
**same mail** (HTTP 200, with `lock_reissued: true`). It does NOT advance.
This means a crashed client can simply retry `/next` without waiting for the
lock to expire.

### 3. End-to-end example

```bash
TOKEN="<your API token>"
BASE="https://mail-api.schaefer.zone"

# 1. Fetch the next mail (locks it)
curl -s -H "Authorization: Bearer $TOKEN" $BASE/next | jq .
# {
#   "uid": 87763,
#   "folder": "INBOX",
#   "from": { "name": "...", "addr": "..." },
#   "subject": "...",
#   "body": { "text": "...", "html": "..." },
#   "attachments": [...],
#   "has_attachment": true,
#   "locked_at": 1781953676,
#   "expires_at": 1781953976
# }

# 2. If you crashed and call /next again, you get the SAME mail back
curl -s -H "Authorization: Bearer $TOKEN" $BASE/next | jq '.uid, .lock_reissued'
# 87763
# true

# 3. (optional) Download an attachment by index
curl -s -H "Authorization: Bearer $TOKEN" \
     $BASE/current/attachments/0 -o invoice.pdf

# 4a. Decide: move to an AI.* subfolder
curl -s -X POST -H "Authorization: Bearer $TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"to":"AI.Aufbewahren.Kaeufe"}' \
     $BASE/move
# {"status":"moved","uid":87763,"from":"INBOX","to":"AI.Aufbewahren.Kaeufe"}

# 4b. OR: skip with a reason (mail is then blocked until admin releases it)
curl -s -X POST -H "Authorization: Bearer $TOKEN" \
     -H "Content-Type: application/json" \
     -d '{
       "reason":"Mail contains a password reset link – cannot assess legitimacy.",
       "category":"uncertain_security",
       "confidence":0.2
     }' \
     $BASE/skip
# {"status":"skipped","uid":87763,"blocked_until":"admin_release"}

# 5. Now /next advances to the next mail
curl -s -H "Authorization: Bearer $TOKEN" $BASE/next | jq '.uid'
# 87750
```

### 4. List / create AI subfolders

```bash
# List all AI.* subfolders
curl -s -H "Authorization: Bearer $TOKEN" $BASE/folders | jq
# {
#   "folders": [
#     { "path": "AI.Spam", "name": "Spam", "special": null },
#     { "path": "AI.Aufbewahren.Kaeufe", "name": "Kaeufe", "special": null },
#     ...
#   ],
#   "count": 14
# }

# Create a new subfolder (max 30 direct AI.* subfolders)
curl -s -X POST -H "Authorization: Bearer $TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"name":"AI.Aufbewahren.NewCat"}' \
     $BASE/folders
# {"status":"created","path":"AI.Aufbewahren.NewCat"}
```

### 5. Request a folder restructure (rename/merge/delete)

The API cannot rename/merge/delete folders on its own. It submits a request
that must be approved in the admin UI:

```bash
curl -s -X POST -H "Authorization: Bearer $TOKEN" \
     -H "Content-Type: application/json" \
     -d '{
       "action":"rename",
       "from":"AI.Aufbewahren.Kaeufe",
       "to":"AI.Aufbewahren.Bestellungen",
       "reason":"Better standard term"
     }' \
     $BASE/restructure-request
# {"status":"request_submitted","id":14}
```

### 6. Audit log

```bash
curl -s -H "Authorization: Bearer $TOKEN" "$BASE/audit?limit=50" | jq
```

---

## Endpoint reference

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/` | none | Self-describing HTML guide (renders in browser) |
| GET | `/health` | none | Liveness check |
| GET | `/next` | Bearer | Lock & fetch next eligible mail. If a lock is already active, returns the same mail again (200, `lock_reissued: true`) |
| GET | `/current` | Bearer | Re-fetch the currently locked mail |
| GET | `/current/attachments/:index` | Bearer | Stream attachment by 0-based index |
| POST | `/move` | Bearer | Move currently locked mail to an `AI.*` folder, release lock |
| POST | `/skip` | Bearer | Skip & block the currently locked mail (requires `reason` + `category`) |
| GET | `/folders` | Bearer | List all `AI.*` subfolders |
| POST | `/folders` | Bearer | Create a new `AI.*` subfolder (refuses beyond 30) |
| POST | `/restructure-request` | Bearer | Submit a rename/merge/delete request for admin approval |
| GET | `/audit` | Bearer | Audit log (query: `?limit=200&since=<unix-seconds>`) |
| `/admin/*` | Cookie | Admin UI (login at `/admin/login`) |

### Response shapes

**`GET /next`** (200 OK):

```jsonc
{
  "uid": 87763,
  "uidvalidity": 1475789156,
  "folder": "INBOX",
  "from":  { "name": "...", "addr": "..." },
  "to":    [{ "name": null, "addr": "..." }],
  "cc":    [],
  "subject": "...",
  "date": "2026-06-19T22:32:19.000Z",
  "message_id": "<...>",
  "in_reply_to": null,
  "headers": { /* all parsed headers */ },
  "body": { "text": "...", "html": "<html>...</html>" },
  "attachments": [
    { "filename": "invoice.pdf", "mime": "application/pdf", "size": 124356, "content_id": null }
  ],
  "has_attachment": true,
  "flags": ["\\Seen"],
  "locked_at": 1781953676,
  "expires_at": 1781953976,
  "lock_reissued": false    // true if /next was called while a lock was already active
}
```

**`GET /next`** (404 – no eligible mail):

```json
{ "error": "no_eligible_mail", "message": "Keine berechtigte Mail gefunden." }
```

**`POST /move`** body:

```json
{ "to": "AI.Aufbewahren.Kaeufe" }
```

**`POST /skip`** body (all fields required except `confidence`):

```json
{
  "reason": "free text, 3–2000 chars",
  "category": "uncertain_security | private_sensitive | needs_human | spam_suspect | other",
  "confidence": 0.2
}
```

---

## Guardrails (what the API does NOT do)

These are deliberate design decisions, not missing features:

- ❌ **No delete** – there is no `DELETE /messages/:id`. Mails can only be moved.
- ❌ **No send / reply / forward** – there is no SMTP path.
- ❌ **No flag manipulation** – except the implicit `\Flagged` on skip.
- ❌ **No batch operations** – exactly one mail at a time. `/move` and `/skip`
  only operate on the currently locked mail.
- ❌ **No advancement on retry** – calling `/next` while a lock is active
  returns the same mail again, so a crashed client can resume seamlessly.
- ❌ **No mails newer than 10h** – so the human always sees fresh mail first.
  Configurable via `MIN_AGE_HOURS`.
- ❌ **No moves outside `AI.*`** – the target whitelist blocks accidental
  moves to Sent/Drafts/Trash/INBOX.
- ❌ **No folder deletion by the API** – rename/merge/delete requests must be
  approved in the admin UI.
- ❌ **No max-30 bypass** – `POST /folders` refuses once 30 direct `AI.*`
  subfolders exist.

---

## Admin UI

Browse to **https://mail-api.schaefer.zone/admin/login** and log in with the
admin password (stored in `.env` as `ADMIN_PASSWORD`).

The admin UI lets you:

- See the currently locked mail and force-release the lock if needed
- See all blocked (skipped) mails and either release them back into the
  `/next` pool, archive them, or delete them
- Approve or reject restructure requests submitted by the agent
- Browse the audit log
- Edit runtime settings (`MIN_AGE_HOURS`, `MAX_SUBFOLDERS`, `LOCK_TIMEOUT_MIN`)

---

## Configuration

All secrets and tunables live in `.env` (chmod 600, never committed):

```env
# Server
PORT=12700
HOST=127.0.0.1
NODE_ENV=production
LOG_LEVEL=info
COOKIE_SECRET=<openssl rand -base64 32>

# Auth
API_TOKEN=<openssl rand -base64 48>
ADMIN_PASSWORD=<strong password>

# IMAP
IMAP_HOST=<your-imap-host>
IMAP_PORT=993
IMAP_USER=<your-imap-user>
IMAP_PASS=<mail-password>

# Defaults (overridable via Admin-UI at runtime)
MIN_AGE_HOURS=10
MAX_SUBFOLDERS=30
LOCK_TIMEOUT_MIN=5
```

A template is provided as `.env.example`.

---

## Deployment

The intended deployment is a single VPS with nginx + Let's Encrypt in front
of the Node.js service. Templates are in `docs/`:

- `docs/ai-mail-api.service` – systemd unit (copy to `/etc/systemd/system/`)
- `docs/nginx.conf` – nginx site config (copy to `/etc/nginx/sites-available/`
  and symlink into `sites-enabled/`)

Typical first-time install:

```bash
# 1. Install Node.js 22, nginx, certbot, sqlite3
apt install -y nginx certbot python3-certbot-nginx sqlite3 build-essential
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt install -y nodejs

# 2. Clone & install
git clone https://gitlab.com/schaefer-services/mail-api.git /root/mail-api
cd /root/mail-api
cp .env.example .env
# edit .env with real values
chmod 600 .env
npm install
npm run build

# 3. systemd service
cp docs/ai-mail-api.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now ai-mail-api

# 4. nginx + TLS
cp docs/nginx.conf /etc/nginx/sites-available/mail-api.schaefer.zone
ln -s /etc/nginx/sites-available/mail-api.schaefer.zone /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
certbot --nginx -d mail-api.schaefer.zone
```

### Operations

```bash
systemctl status  ai-mail-api
systemctl restart ai-mail-api
journalctl -u ai-mail-api -f                  # live logs

sqlite3 /root/mail-api/data/state.db \
  "SELECT * FROM audit_log ORDER BY ts DESC LIMIT 20;"

sqlite3 /root/mail-api/data/state.db \
  ".backup /root/mail-api/data/state.db.bak"  # backup
```

---

## Project layout

```
mail-api/
├── .env.example              # Template for environment config
├── .gitignore                # Excludes .env, node_modules, dist, data/
├── .gitlab-ci.yml            # CI include (existing)
├── README.md                 # This file
├── package.json              # Node.js manifest
├── tsconfig.json             # TypeScript config
├── docs/
│   ├── API.md                # Long-form documentation
│   ├── ai-mail-api.service   # systemd unit template
│   └── nginx.conf            # nginx site template
├── public/                   # Static assets (currently empty)
└── src/
    ├── server.ts             # Fastify bootstrap, route registration, background jobs
    ├── db/
    │   ├── index.ts          # better-sqlite3 wrapper, applies schema on boot
    │   └── schema.sql        # Tables: current_lock, blocked_mails,
    │                         #        restructure_requests, audit_log, settings
    ├── lib/
    │   ├── imap.ts           # imapflow wrapper (single conn, reconnect on failure)
    │   ├── lock.ts           # Single-row lock table (id=1)
    │   ├── blocked.ts        # Blocked-mail registry (skip = block)
    │   ├── audit.ts          # Append-only audit logger
    │   ├── auth.ts           # Bearer token + admin session helpers
    │   └── settings.ts       # Runtime-overridable settings
    ├── routes/
    │   ├── root.ts           # GET /  (self-describing HTML)
    │   ├── health.ts         # GET /health
    │   ├── next.ts           # GET /next, /current, /current/attachments/:idx
    │   ├── move_skip.ts      # POST /move, /skip
    │   └── folders_restructure_audit.ts  # GET/POST /folders,
    │                                      # POST /restructure-request,
    │                                      # GET /audit
    └── admin/
        └── routes.ts         # HTMX-based admin UI (/admin/*)
```

### Tech stack

| Layer | Choice | Why |
|---|---|---|
| Language | TypeScript 5 | Type safety, single language across backend + templates |
| Runtime | Node.js 22 LTS | Battle-tested, native ESM, fast cold start |
| HTTP | Fastify 5 | 2–3× faster than Express, schema validation, built-in logging |
| IMAP | imapflow | Direct IMAP w/ connection pooling, IDLE support, mature |
| Mail parsing | mailparser | Robust MIME/quoted-printable/HTML handling |
| DB | better-sqlite3 | Synchronous SQLite, perfect for single-process, no async overhead |
| Validation | zod | Schema validation for request bodies |
| Admin UI | HTMX + vanilla CSS | ~50 KB payload, no build step, server-rendered |
| Process manager | systemd | Native, zero extra deps |
| TLS | nginx + Let's Encrypt | Standard, auto-renewing |

### Data model (SQLite)

- `current_lock` – single row (id=1), holds the currently locked mail
- `blocked_mails` – skipped mails, held until admin release
- `restructure_requests` – rename/merge/delete requests awaiting approval
- `audit_log` – append-only log of every action
- `settings` – key/value runtime settings

### Background jobs

- **Lock auto-release**: every 30s, expires locks older than
  `LOCK_TIMEOUT_MIN` (default 5 min). Only kicks in if the agent crashed
  without calling `/move` or `/skip`.

---

## License

Private project of Michael Schäfer. Not for redistribution.
