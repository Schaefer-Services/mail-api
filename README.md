# Mail-API

A strict HTTP API that lets an AI agent **read** and **move** emails from an
IMAP mailbox. No delete, no send, no batch operations — by design.

Public endpoint: **https://mail-api.schaefer.zone**

---

## How to use

### 1. Quick start (read & file one email)

```bash
TOKEN="<your API token>"

# Get the next eligible mail (oldest, ≥10h old, not yet blocked).
# Returns the FULL mail: headers + body + attachments list.
curl -s -H "Authorization: Bearer $TOKEN" \
     https://mail-api.schaefer.zone/next | jq

# If you already have a mail locked and call /next again,
# you'll get 409 + the SAME mail back. /next never silently
# advances — you must finish the current mail first.

# Move the current mail into an AI.* subfolder.
curl -s -X POST -H "Authorization: Bearer $TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"to":"AI.Aufbewahren.Kaeufe"}' \
     https://mail-api.schaefer.zone/move

# Now /next will return the next mail.
```

### 2. Endpoints (quick reference)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/` | none | Self-describing HTML guide (open in browser) |
| GET | `/health` | none | Liveness check |
| GET | `/next` | Bearer | Lock & fetch next eligible mail |
| GET | `/current` | Bearer | Re-fetch currently locked mail |
| GET | `/current/attachments/:index` | Bearer | Stream attachment (0-based index) |
| POST | `/move` | Bearer | Move current mail, release lock |
| POST | `/skip` | Bearer | Skip & block current mail (admin must release) |
| GET | `/folders` | Bearer | List all AI.* subfolders |
| POST | `/folders` | Bearer | Create new AI.* subfolder (max 30) |
| POST | `/restructure-request` | Bearer | Request rename/merge/delete (admin approves) |
| GET | `/audit` | Bearer | Audit log |
| — | `/admin/*` | Cookie | Admin UI (browser) |

### 3. Authentication

Send the API token in the `Authorization` header:

```
Authorization: Bearer <API_TOKEN>
```

Without it, every protected endpoint returns `401 Unauthorized`.

### 4. The single-lock model (read this carefully)

```
                  ┌────────────────────┐
                  │  IDLE              │
                  │  (no mail locked)  │
                  └─────────┬──────────┘
                            │ GET /next
                            │ (creates lock)
                            ▼
                  ┌──────────────────────────┐
                  │  CURRENT (locked)        │
                  │                          │
                  │  GET /next → 409 +       │
                  │     same mail again      │  ← /next never advances
                  │                          │     while a lock is active
                  │  Only two exits:         │
                  │   POST /move             │
                  │   POST /skip             │
                  └──────────┬───────────────┘
                             │
                             ▼
                  ┌────────────────────┐
                  │  IDLE              │
                  └────────────────────┘
```

**Why?** So the agent can never "shop through" the inbox. It must finish
each mail before getting the next one. If the agent crashes after `/next`
without calling `/move` or `/skip`, the lock auto-releases after 5 minutes
(configurable via `LOCK_TIMEOUT_MIN`).

### 5. Skipping a mail

Skip is a **strong** signal: the mail gets flagged (`\Flagged` in IMAP) and
recorded in a `blocked_mails` table. It will **never** come back via `/next`
until a human releases it in the admin UI.

Use it when the agent cannot confidently decide what to do with a mail
(e.g. unclear security context, sensitive personal content).

```bash
curl -s -X POST -H "Authorization: Bearer $TOKEN" \
     -H "Content-Type: application/json" \
     -d '{
       "reason": "Mail enthält Passwort-Reset-Link – kann nicht beurteilen ob Phishing.",
       "category": "uncertain_security",
       "confidence": 0.3
     }' \
     https://mail-api.schaefer.zone/skip
```

`category` is one of:
- `uncertain_security` — login attempts, password resets, ID uploads
- `private_sensitive` — clearly personal correspondence the AI shouldn't touch
- `needs_human` — anything else requiring human judgement
- `spam_suspect` — looks like spam but not 100% sure
- `other`

### 6. Reading attachments

`/next` returns metadata for every attachment but **not** the bytes. Stream
them on demand:

```bash
# Download the first attachment of the currently locked mail
curl -s -H "Authorization: Bearer $TOKEN" \
     https://mail-api.schaefer.zone/current/attachments/0 \
     -o attachment.pdf
```

### 7. Listing and creating folders

```bash
# List all AI.* subfolders
curl -s -H "Authorization: Bearer $TOKEN" \
     https://mail-api.schaefer.zone/folders | jq

# Create a new AI subfolder
curl -s -X POST -H "Authorization: Bearer $TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"name":"AI.Aufbewahren.Hosting"}' \
     https://mail-api.schaefer.zone/folders
```

Returns `400 max_subfolders_reached` if there are already 30 direct
`AI.*` subfolders (configurable via `MAX_SUBFOLDERS`).

### 8. Requesting folder restructure

The agent cannot rename, merge, or delete folders directly. It submits a
request that the admin must approve:

```bash
curl -s -X POST -H "Authorization: Bearer $TOKEN" \
     -H "Content-Type: application/json" \
     -d '{
       "action": "rename",
       "from": "AI.Aufbewahren.Kaeufe",
       "to":   "AI.Aufbewahren.Bestellungen",
       "reason": "Besserer Standardbegriff"
     }' \
     https://mail-api.schaefer.zone/restructure-request
```

`action` is one of `rename`, `merge`, `delete`. The admin sees it in the
dashboard at `https://mail-api.schaefer.zone/admin/restructure` and can
approve or reject.

### 9. Audit log

```bash
# Last 200 entries
curl -s -H "Authorization: Bearer $TOKEN" \
     https://mail-api.schaefer.zone/audit | jq

# Entries since a Unix timestamp
curl -s -H "Authorization: Bearer $TOKEN" \
     "https://mail-api.schaefer.zone/audit?since=$(date -d '1 hour ago' +%s)&limit=500" | jq
```

### 10. Admin UI

Open `https://mail-api.schaefer.zone/admin/login` in a browser. Login with
the admin password (stored in `.env`). The UI lets you:

- See the currently locked mail and force-release the lock if needed
- Review blocked mails: release / archive / delete
- Approve or reject folder restructure requests
- Browse the audit log
- Edit runtime settings (`MIN_AGE_HOURS`, `MAX_SUBFOLDERS`, `LOCK_TIMEOUT_MIN`)

### 11. Common status codes

| Code | When | Body |
|---|---|---|
| 200 | Success | depends on endpoint |
| 400 | Bad request body (validation failed, target not allowed, max subfolders reached) | `{ "error": "...", "message": "..." }` |
| 401 | Missing or wrong Bearer token | `{ "error": "unauthorized" }` |
| 404 | No eligible mail / no active lock / attachment not found | `{ "error": "..." }` |
| 409 | Lock already active (when calling `/next`) or no lock (when calling `/move`/`/skip`) | `{ "error": "lock_active" or "no_active_lock", "mail": {...} }` |

---

## Project overview

### What this is

A self-hosted HTTP API that wraps an IMAP mailbox with strict operational
rules. Built so an AI agent can autonomously triage an inbox without the
risk of deleting, sending, or batch-processing anything.

### Tech stack

- **Runtime:** Node.js 22 LTS
- **Language:** TypeScript 5 (strict)
- **HTTP:** Fastify 5
- **IMAP:** imapflow (direct IMAP, persistent connection, no `himalaya` CLI)
- **DB:** better-sqlite3 (state, locks, blocked mails, audit log)
- **Validation:** zod
- **Admin UI:** server-rendered HTML with HTMX (no SPA, no build step)
- **Deployment:** systemd + nginx + Let's Encrypt

### Layout

```
.
├── .env.example                 # Template for secrets (real .env is gitignored)
├── .gitignore                   # Excludes .env, node_modules, dist, data, CREDENTIALS.txt
├── .gitlab-ci.yml               # CI include (existing)
├── package.json
├── tsconfig.json
├── README.md                    # This file
├── docs/
│   ├── API.md                   # Full deployment & operations guide
│   ├── ai-mail-api.service      # systemd unit template
│   └── nginx.conf               # nginx site template
└── src/
    ├── server.ts                # Fastify bootstrap
    ├── routes/
    │   ├── root.ts              # Self-describing landing page (HTML)
    │   ├── health.ts            # GET /health
    │   ├── next.ts              # GET /next, /current, /current/attachments/:i
    │   ├── move_skip.ts         # POST /move, /skip
    │   └── folders_restructure_audit.ts
    ├── admin/
    │   └── routes.ts            # /admin/* (HTMX UI)
    ├── lib/
    │   ├── imap.ts              # imapflow wrapper, connection pool
    │   ├── lock.ts              # Single-row lock management
    │   ├── blocked.ts           # Blocked-mail registry
    │   ├── audit.ts             # Audit logger
    │   ├── auth.ts              # Bearer + cookie auth
    │   └── settings.ts          # Runtime settings store
    └── db/
        ├── index.ts             # better-sqlite3 bootstrap
        └── schema.sql           # Tables: current_lock, blocked_mails,
                                 #        restructure_requests, audit_log, settings
```

### State

All state lives in a single SQLite file (`data/state.db`, gitignored).
The mailserver itself is the source of truth for mail content; SQLite only
holds:

- `current_lock` — which mail is currently locked (single row, id=1)
- `blocked_mails` — skipped mails awaiting admin release
- `restructure_requests` — pending rename/merge/delete requests
- `audit_log` — append-only action log
- `settings` — runtime-overridable config

### Guardrails (built-in safety)

1. **Single-lock model** — only one mail active at a time
2. **Min-age filter** — mails newer than `MIN_AGE_HOURS` are never served
3. **Skip = Block** — skipped mails are held until admin release
4. **Auto-release** — lock expires after `LOCK_TIMEOUT_MIN` (default 5)
5. **Folder whitelist** — move targets must start with `AI.`
6. **Max 30 subfolders** — `POST /folders` refuses beyond that
7. **No destructive ops** — no DELETE, no SEND endpoints at all
8. **Audit log** — every action recorded with timestamp + IP
9. **Target whitelist** — `/move` accepts only `AI.*` targets, never Sent/Drafts/Trash

### Deployment

See `docs/API.md` for the full guide. TL;DR:

```bash
cp .env.example .env
# fill in real values
npm install
npm run build        # tsc + copies schema.sql into dist/
sudo cp docs/ai-mail-api.service /etc/systemd/system/
sudo systemctl enable --now ai-mail-api
sudo cp docs/nginx.conf /etc/nginx/sites-available/mail-api.schaefer.zone
sudo ln -s /etc/nginx/sites-available/mail-api.schaefer.zone /etc/nginx/sites-enabled/
sudo certbot --nginx -d mail-api.schaefer.zone
```

### Development

```bash
npm install
npm run dev          # tsx watch (hot reload on save)
```

Logs go to stdout (pino). In production, journald captures them:
`journalctl -u ai-mail-api -f`.

### License

Private project of Michael Schäfer.
