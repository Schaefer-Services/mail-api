# Architecture – Mail-API

> Schäfer Services · mail-api · Node.js 22 + Fastify 5 + SQLite + IMAP

## Überblick

Die Mail-API ist eine bewusst reduzierte HTTP-Schnittstelle, über die ein
KI-Agent E-Mails aus einem IMAP-Postfach lesen und in vorgegebene AI-Unterordner
verschieben kann. Die Architektur folgt dem Prinzip der minimalen Angriffsfläche:
es gibt weder Lösch- noch Versand- noch Batch-Operationen, und jeder Zugriff
ist authentifiziert, geloggt und an strikte Guardrails gekoppelt. Dadurch
entsteht ein nachvollziehbarer, auditierbarer Datenfluss, der auch bei
fehlerhaftem Agent-Verhalten keine irreversiblen Schäden am Postfach anrichten
kann.

```
┌──────────────────────────────────────────────────────────┐
│  LLM-Agent (z.B. Z.ai, Claude, GPT)                      │
│  - Holt via /next genau EINE Mail                         │
│  - Verschiebt sie via /move in AI.*-Subfolder             │
│  - Oder überspringt via /skip (blockt bis Admin-Release)  │
└──────────────────────────────────────────────────────────┘
                  │ HTTPS Bearer-Token
                  ▼
┌──────────────────────────────────────────────────────────┐
│  nginx + Let's Encrypt (TLS, Reverse Proxy)              │
│  https://mail-api.schaefer.zone                          │
└──────────────────────────────────────────────────────────┘
                  │
                  ▼
┌──────────────────────────────────────────────────────────┐
│  Node.js 22 + Fastify 5 (Port 12700, 127.0.0.1)          │
│  ─ src/server.ts (Bootstrap, Background-Jobs)            │
│  ─ src/routes/* (REST-Endpoints)                         │
│  ─ src/admin/routes.ts (HTMX-Admin-UI)                   │
└──────────────────────────────────────────────────────────┘
            │                              │
            ▼                              ▼
┌────────────────────┐         ┌───────────────────────────┐
│  SQLite (state.db) │         │  IMAP-Server (imapflow)   │
│  - current_lock    │         │  - Single-Conn + Reconnect│
│  - blocked_mails   │         │  - Holt nächste Mail      │
│  - restructure_req │         │  - Verschiebt nach AI.*   │
│  - audit_log       │         │                           │
│  - settings        │         │                           │
└────────────────────┘         └───────────────────────────┘
```

## Schichtenmodell

### HTTP-Schicht (Fastify)

Die HTTP-Schicht besteht aus einem Fastify-Server mit Plug-ins für Cookies,
Form-Body-Parsing und statische Dateien. Jede Route ist in einer eigenen Datei
unter `src/routes/` definiert und beim Server-Start registriert. Die
Authentifizierung läuft über einen Bearer-Token-Header für die API-Endpoints
und über einen signierten Cookie für die Admin-UI. Validierung von Request-Bodies
erfolgt via Zod-Schemata, was typsichere und dedizierte Fehlermeldungen
gewährleistet. Dadurch bleibt die HTTP-Schicht schlank und delegiert alle
Geschäftslogik an die Lib-Schicht.

### Lib-Schicht (Geschäftslogik)

Die Lib-Schicht kapselt alle Zustandsübergänge und IMAP-Operationen. `lock.ts`
verwaltet den Single-Row-Lock in SQLite, `blocked.ts` hält übersprungene Mails
fest, und `imap.ts` kapselt imapflow mit automatischem Reconnect. Die
Audit-Logger in `audit.ts` schreiben jeden Lese-, Move- und Skip-Vorgang in ein
Append-Only-Log. Settings in `settings.ts` sind zur Laufzeit über das Admin-UI
änderbar, ohne dass ein Neustart nötig wäre. Diese Trennung sorgt dafür, dass
die Routen-Dateien ausschließlich HTTP-Konvertierung und Delegation übernehmen.

### Datenbankschicht (SQLite)

SQLite wird über better-sqlite3 synchron eingebunden, was für einen
Single-Process-Server optimal ist und async-Overhead vermeidet. Beim Start wird
das Schema aus `src/db/schema.sql` idempotent angewendet. Die wichtigsten Tabellen
sind `current_lock` (genau eine Zeile, id=1), `blocked_mails`, `restructure_requests`,
`audit_log` und `settings`. Alle Schreibvorgänge sind in kurze Transaktionen
gekapselt, um Race-Conditions zwischen gleichzeitigen Requests zu vermeiden.
Backups erfolgen über den SQLite-eigenen `.backup`-Befehl, der auch während des
laufenden Betriebs konsistente Snapshots liefert.

## Single-Lock-State-Machine

Das Herzstück der Architektur ist die Single-Lock-State-Machine. Zu jedem
Zeitpunkt darf höchstens eine Mail „gelockt" sein. Der Lock wird durch `GET /next`
gesetzt und durch `POST /move` oder `POST /skip` wieder freigegeben. Sollte der
Agent nach `/next` abstürzen, liefert ein erneuter `/next`-Aufruf dieselbe Mail
zurück (`lock_reissued: true`) anstatt zur nächsten zu springen. Ein
Background-Job gibt den Lock nach `LOCK_TIMEOUT_MIN` (Standard 5 Minuten)
automatisch frei, falls weder `/move` noch `/skip` aufgerufen wurden. Dieses
Design macht den Agent idempotent und absturzsicher ohne komplexe Recovery-Logik.

## Guardrails als architektonische Eigenschaft

Die Guardrails sind nicht optional, sondern in jeder Schicht durchgesetzt. Die
Target-Whitelist prüft in der Lib-Schicht, dass Move-Ziele mit `AI.` beginnen,
bevor der IMAP-Aufruf erfolgt. Die 10-Stunden-Regel filtert schon im IMAP-Query
nach Datum. Die Max-30-Subfolder-Prüfung läuft vor dem CREATE-IMAP-Kommando. Das
Fehlen von DELETE-, SEND- oder Flag-Endpoints ist eine bewusste Entscheidung auf
HTTP-Ebene, die auch durch spätere Route-Ergänzungen nicht umgangen werden kann.
So bleibt die Angriffsfläche minimal, selbst wenn der Agent kompromittiert wird.

## Hintergrundjobs

Zwei regelmäßige Hintergrundjobs laufen im Server-Prozess. Der erste prüft alle
30 Sekunden, ob der aktuelle Lock älter als `LOCK_TIMEOUT_MIN` ist, und gibt ihn
gegebenenfalls frei. Der zweite bereinigt abgelaufene Sessions und alte
Audit-Log-Einträge nach konfigurierbarer Retention. Beide Jobs sind so
implementiert, dass sie auch bei einem SQLite-Lock-Fehler nicht den Server
abstürzen lassen. Ihre Intervalle sind bewusst grob gewählt, um die IMAP-Verbindung
und die SQLite-I/O nicht zu belasten.

## Erweiterbarkeit

Neue Endpunkte können als weitere Datei unter `src/routes/` ergänzt und in
`server.ts` registriert werden. Neue Guardrails sollten immer in der Lib-Schicht
verankert werden, damit sie für alle Endpoints greifen. Neue IMAP-Operationen
sollten über die zentrale `imap.ts`-Wrapper laufen, damit Reconnect-Logik und
Connection-Pooling erhalten bleiben. Neue Datenbanktabellen werden im Schema
angelegt und beim nächsten Start automatisch migriert. So bleibt das System
auch beiwachsender Funktionalität konsistent und wartbar.
