# AI-Mail-API – Documentation

**URL:** https://mail-api.schaefer.zone
**Hosted on:** vps1.schaefer.zone
**Path on VPS:** /root/2026-06_ai-mail/api/
**Runtime:** Node.js 22 LTS + Fastify + imapflow + better-sqlite3

## Was ist das?

Eine strikte HTTP-API, über die eine KI E-Mails aus dem Postfach
`michael@schaefer.zone` lesen und verschieben kann. Sie ist bewusst
reduziert auf genau die Funktionen, die notwendig sind, und enthält
mehrere Schutzmechanismen gegen Missbrauch.

## Endpoints (alle unter /)

| Method | Path                          | Auth   | Zweck                                            |
|--------|-------------------------------|--------|--------------------------------------------------|
| GET    | /                             | nein   | Selbstbeschreibende Startseite (HTML)            |
| GET    | /health                       | nein   | Liveness                                         |
| GET    | /next                         | Bearer | Holt nächste Mail (≥10h alt, nicht geblockt)     |
| GET    | /current                      | Bearer | Aktuell gelockte Mail erneut                     |
| GET    | /current/attachments/:index   | Bearer | Anhang-Stream                                    |
| POST   | /move                         | Bearer | Mail verschieben, Lock aufheben                  |
| POST   | /skip                         | Bearer | Mail überspringen, blockieren                    |
| GET    | /folders                      | Bearer | AI-Subordner auflisten                           |
| POST   | /folders                      | Bearer | Neuen AI-Subordner anlegen (max 30)              |
| POST   | /restructure-request          | Bearer | Antrag auf rename/merge/delete                   |
| GET    | /audit                        | Bearer | Audit-Log lesen                                  |
| GET    | /admin/*                      | Cookie | Admin-UI                                         |

## Authentifizierung

### API-Token (für KI-Agenten)

Im Header:
```
Authorization: Bearer <API_TOKEN>
```

Der Token liegt in `/root/2026-06_ai-mail/api/.env` (Variable `API_TOKEN`,
chmod 600, owner root). Er ist 64-stellig (URL-safe Base64).

### Admin-Passwort (für Browser-Zugriff)

- URL: `https://mail-api.schaefer.zone/admin/login`
- Variable `ADMIN_PASSWORD` in `.env`
- Session-Cookie `ai_mail_admin`, 8h gültig

## Schutzmechanismen (Guardrails)

1. **Single-Lock-Modell** – Es ist zu jedem Zeitpunkt höchstens eine Mail
   "gelockt". `/next` liefert 409 + die bereits gelockte Mail, solange
   der Lock nicht per `/move` oder `/skip` aufgehoben wurde.
2. **10-Stunden-Regel** – Mails jünger als 10 Stunden (einstellbar via
   `MIN_AGE_HOURS`) werden nicht ausgeliefert.
3. **Skip = Block** – Übersprungene Mails werden mit IMAP-Flag `\Flagged`
   markiert und in der Tabelle `blocked_mails` festgesetzt. Sie erscheinen
   nicht erneut in `/next`, bis ein Admin sie im Admin-UI freigibt.
4. **Auto-Release nach 5 Min** – Falls der Agent nach `/next` abstürzt
   und weder `/move` noch `/skip` aufruft, gibt ein Background-Job den
   Lock nach `LOCK_TIMEOUT_MIN` Minuten frei.
5. **Target-Whitelist** – Move-Targets müssen mit `AI.` beginnen.
   Mails können nicht nach Sent/Drafts/Trash/INBOX verschoben werden.
6. **Max-30-Subordner** – Bei `POST /folders` wird ab 30 direkten
   AI-Subordnern abgelehnt.
7. **Kein Löschen, kein Versenden** – Es gibt absichtlich keine DELETE-,
   SEND- oder REPLY-Endpoints. Umstrukturierungen (rename/merge/delete
   von AI-Ordnern) gehen nur über den Antrag-Prozess, den der Admin
   genehmigen muss.
8. **Audit-Log** – Jede Aktion (read/move/skip/folder_create/
   restructure_request/admin_action/lock_auto_release) wird in
   SQLite-Tabelle `audit_log` geschrieben.

## Konfiguration (.env)

Pfad: `/root/2026-06_ai-mail/api/.env` (chmod 600, owner root)

```env
# Server
PORT=12700
HOST=127.0.0.1
NODE_ENV=production
LOG_LEVEL=info
COOKIE_SECRET=<random 32 bytes>

# Auth
API_TOKEN=<64-stelliger Token>
ADMIN_PASSWORD=<starkes Passwort>

# IMAP
IMAP_HOST=<your-imap-host>
IMAP_PORT=993
IMAP_USER=<your-imap-user>
IMAP_PASS=<mail-password>

# Defaults (overridable via Admin-UI)
MIN_AGE_HOURS=10
MAX_SUBFOLDERS=30
LOCK_TIMEOUT_MIN=5
```

## Verzeichnisstruktur

```
/root/2026-06_ai-mail/api/
├── .env                  # Secrets (chmod 600)
├── package.json
├── tsconfig.json
├── README.md
├── docs/
│   ├── API.md            # Diese Datei
│   └── CREDENTIALS.txt   # Zugangsdaten (chmod 600)
├── data/
│   └── state.db          # SQLite-Datenbank
├── public/               # Statische Assets für Admin-UI
├── src/
│   ├── server.ts         # Einstiegspunkt
│   ├── routes/
│   │   ├── root.ts
│   │   ├── health.ts
│   │   ├── next.ts
│   │   ├── move_skip.ts
│   │   └── folders_restructure_audit.ts
│   ├── admin/
│   │   └── routes.ts     # Admin-UI (HTMX)
│   ├── lib/
│   │   ├── imap.ts       # imapflow-Wrapper
│   │   ├── lock.ts       # Lock-Verwaltung
│   │   ├── blocked.ts    # Blocked-Mail-Verwaltung
│   │   ├── audit.ts      # Audit-Logger
│   │   ├── auth.ts       # Bearer + Cookie-Auth
│   │   └── settings.ts   # Settings-Store
│   └── db/
│       ├── index.ts      # better-sqlite3
│       └── schema.sql
└── dist/                 # Compiled JS (von tsc)
```

## Betrieb

### Service starten / stoppen / Status

```bash
systemctl status  ai-mail-api
systemctl restart ai-mail-api
systemctl stop    ai-mail-api
journalctl -u ai-mail-api -f    # Live-Logs
```

### Build nach Code-Änderung

```bash
cd /root/2026-06_ai-mail/api
npm run build
systemctl restart ai-mail-api
```

### Logs

- **App-Logs:** `journalctl -u ai-mail-api`
- **Audit-Log:** in SQLite (`SELECT * FROM audit_log ORDER BY ts DESC LIMIT 100;`)
  oder via `GET /audit` oder via Admin-UI `/admin/audit`
- **nginx-Logs:** `/var/log/nginx/mail-api.access.log` und `.error.log`

### Backup

Die einzige zustandsbehaftete Datei ist `data/state.db`. Sie sollte
regelmäßig gesichert werden:

```bash
sqlite3 /root/2026-06_ai-mail/api/data/state.db ".backup /root/2026-06_ai-mail/api/data/state.db.bak"
```

(ein cron-Job mit `0 * * * *` stündlich wäre sinnvoll)

## Beispiel-Workflow

```bash
TOKEN=<dein-API-token>

# 1. Nächste Mail holen
curl -s -H "Authorization: Bearer $TOKEN" \
     https://mail-api.schaefer.zone/next | jq

# 2. Wenn 409: die bereits gelockte Mail anzeigen
curl -s -H "Authorization: Bearer $TOKEN" \
     https://mail-api.schaefer.zone/current | jq

# 3. Wenn Anhang: laden
curl -s -H "Authorization: Bearer $TOKEN" \
     https://mail-api.schaefer.zone/current/attachments/0 -o file.pdf

# 4. Verschieben
curl -s -X POST -H "Authorization: Bearer $TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"to":"AI.Aufbewahren.Kaeufe"}' \
     https://mail-api.schaefer.zone/move

# 5. Oder überspringen
curl -s -X POST -H "Authorization: Bearer $TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"reason":"Kann nicht beurteilen","category":"needs_human","confidence":0.2}' \
     https://mail-api.schaefer.zone/skip
```

## Sicherheits-Checkliste

- [x] HTTPS-only (nginx mit Let's Encrypt)
- [x] Bearer-Token-Auth für alle API-Endpunkte
- [x] Cookie-Auth für Admin-UI (httpOnly, secure, sameSite=strict)
- [x] `.env` mit chmod 600
- [x] `state.db` mit chmod 600
- [x] Keine Credentials im Source-Code
- [x] Target-Whitelist für /move (nur AI.*)
- [x] Quota-Check für /folders (max 30)
- [x] Skip = dauerhafte Sperre bis Admin-Release
- [x] Audit-Log für jede Aktion
- [x] IP-Logging im Audit-Log
- [ ] IP-Whitelist (optional, nachrüstbar via nginx `allow/deny`)
