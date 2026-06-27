# Development – Mail-API

> Schäfer Services · mail-api · Entwicklungshinweise und Workflow

## Voraussetzungen

Für die lokale Entwicklung wird Node.js 22 LTS benötigt. Die nativen
Bindings von better-sqlite3 erfordern einen C++-Compiler (`build-essential`
unter Debian/Ubuntu, Xcode Command Line Tools unter macOS). Als Editor
empfiehlt sich VS Code mit den Erweiterungen ESLint, Prettier und SQLite.
Optional kann `sqlite3` als CLI installiert werden, um während der Entwicklung
direkt auf die lokale `state.db` zu schauen. Die IMAP-Verbindung kann gegen
einen lokalen Test-Server (z.B. docker-mailserver) oder gegen das
Produktions-Postfach im Read-Only-Modus getestet werden.

## Setup

Nach dem Klonen des Repos wird mit `npm install` alles installiert, inklusive
der Dev-Abhängigkeiten wie TypeScript und tsx. Die `.env`-Datei wird aus
`.env.example` kopiert und mit Testwerten befüllt. Für lokale Tests kann
`MIN_AGE_HOURS=0` gesetzt werden, damit auch frische Mails bearbeitet werden.
Der Dev-Server läuft mit `npm run dev` (tsx watch) und startet bei jeder
Änderung automatisch neu. Standardmäßig lauscht er auf `127.0.0.1:12700`. Die
Admin-UI ist dann unter `http://localhost:12700/admin/login` erreichbar.

## Build und Start

Der Build erfolgt über `npm run build` und besteht aus zwei Schritten: `tsc`
kompiliert TypeScript nach `dist/`, und der Schema-SQL-File wird nach
`dist/db/schema.sql` kopiert. Gestartet wird mit `npm start` bzw.
`node dist/server.js`. Der Build ist deterministisch und sollte immer vor
jedem Commit laufen, um Tippfehler in TypeScript frühzeitig zu fangen. Die
produktive `.env` sollte nie lokal geladen werden, sondern immer mit
Test-Credentials überschrieben werden.

## Tests und manuelle Checks

Aktuell gibt es keine automatisierten Tests; die Validierung erfolgt manuell
über `curl`-Skripte und die Admin-UI. Vor jedem Commit sollten mindestens die
folgenden Szenarien durchgespielt werden: `/next` liefert die älteste Mail,
`/move` verschiebt in einen gültigen `AI.*`-Ordner, `/skip` mit reason+category
blockt die Mail, `/next` nach Crash liefert dieselbe Mail (`lock_reissued:true`),
und `/folders` listet alle AI-Subfolder. Die Admin-UI sollte Login,
Lock-Release, Blocked-Liste und Audit-Log sauber rendern. Schema-Migrationen
sollten mit einer leeren `state.db` getestet werden.

## Coding-Stil

Code wird in TypeScript geschrieben, strikt typisiert via `tsconfig.json`. ESM
wird nativ verwendet, alle Imports benötigen `.js`-Endungen. Funktionsnamen und
Variablen sind englisch, Kommentare und Dokumentation dürfen deutsch sein. Jede
neue Route wird als eigene Datei unter `src/routes/` angelegt und in `server.ts`
registriert. Neue Geschäftslogik gehört nach `src/lib/`, neue Datenbanktabellen
nach `src/db/schema.sql`. Zod-Schemata werden inline in den Routen definiert,
um Request- und Response-Form nah beieinander zu halten.

## Git-Workflow

Der `main`-Branch ist immer deploybar. Features werden auf `feature/<name>`
entwickelt und per Merge Request reviewed. Commit-Messages folgen Conventional
Commits (`feat:`, `fix:`, `docs:`, `refactor:`). Vor jedem Merge muss `npm run
build` durchlaufen und alle manuellen Checks erfolgreich gewesen sein. Tags
folgen SemVer (`v1.0.0`, `v1.0.1`). Der CHANGELOG sollte bei größeren Änderungen
nachgeführt werden, ist aber aktuell nicht zwingend.

## Neue Guardrails hinzufügen

Neue Guardrails sollten immer in der Lib-Schicht verankert werden, damit sie für
alle Endpoints automatisch gelten. Beispiele: neue Whitelist-Prüfungen in
`src/lib/imap.ts` vor dem Move, neue Header-Checks in `src/lib/auth.ts`, neue
Limits in `src/lib/settings.ts` mit Admin-UI-Override. Jede Guardrail muss im
README unter „Guardrails" dokumentiert werden, damit sie nicht versehentlich
entfernt wird. Tests für Guardrails sollten mindestens einen gültigen und einen
ungültigen Request pro Prüfung abdecken.

## Debugging

Bei Verbindungsproblemen zur IMAP-Box hilft `LOG_LEVEL=debug` in der `.env`.
Die Logs laufen nach stdout und können via `journalctl -u ai-mail-api -f`
verfolgt werden. SQLite kann parallel via `sqlite3 data/state.db` inspiziert
werden, ohne den Server zu stören. Die Admin-UI zeigt den aktuellen Lock,
blockierte Mails und das Audit-Log live. Bei Race-Conditions hilft es, die
Intervalle der Hintergrundjobs hochzusetzen und die SQLite-Transaktionen
explizit zu locken. Im Produktivsystem sollten Debug-Logs nur kurzfristig
aktiviert werden, weil sie sehr verbose sind.
