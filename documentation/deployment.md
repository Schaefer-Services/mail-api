# Deployment – Mail-API

> Schäfer Services · mail-api · Produktiv-Setup auf vps1.schaefer.zone

## Deployment-Ziel

Die Mail-API läuft produktiv auf vps1.schaefer.zone unter der Domain
`https://mail-api.schaefer.zone`. Das Setup ist bewusst klassisch gewählt:
Node.js direkt auf dem Host mit systemd als Prozessmanager, nginx als
Reverse-Proxy mit Let's-Encrypt-TLS. Auf einen Container wird verzichtet, weil
die IMAP-Verbindung lange lebt und SQLite ohnehin an eine lokale Datei gebunden
ist. Diese Architektur minimiert Betriebsaufwand und gibt volle Kontrolle über
Log-Rotation, Backup-Integrität und Connection-Debugging.

## Voraussetzungen

Vor der Installation müssen Node.js 22 LTS, nginx, certbot, sqlite3 und
Build-Tools für native Module auf dem Host installiert sein. Das Repository
wird nach `/root/mail-api` geklont und mit `npm install` sowie `npm run build`
kompiliert. Die `.env`-Datei wird aus `.env.example` kopiert, mit echten Werten
befüllt und auf `chmod 600` gesetzt. Insbesondere `API_TOKEN` und
`ADMIN_PASSWORD` sollten mit `openssl rand -base64 48` bzw. einem starken
Passwort-Generator erzeugt werden. Die IMAP-Credentials müssen Lesezugriff auf
das zu bearbeitende Postfach gewähren.

## systemd-Service

Der systemd-Service ist in `docs/ai-mail-api.service` als Vorlage enthalten.
Er startet den Server als `node /root/mail-api/dist/server.js` unter dem User
`root` mit `EnvironmentFile=/root/mail-api/.env`. Restart ist auf `always`
gesetzt, sodass ein Absturz automatisch zu einem Neustart führt. Logs laufen
über `journalctl -u ai-mail-api -f` mit. Nach Code-Änderungen genügt ein
`npm run build` im Repo gefolgt von `systemctl restart ai-mail-api`. Der
Service bleibt auch unter Last stabil, weil Node.js 22 ESM nativ unterstützt
und Fastify 5 eine sehr geringe Memory-Footprint hat.

## nginx + Let's Encrypt

Die nginx-Konfiguration liegt als Vorlage in `docs/nginx.conf` und wird nach
`/etc/nginx/sites-available/mail-api.schaefer.zone` kopiert. Sie leitet HTTPS
auf `http://127.0.0.1:12700` weiter, setzt Sicherheits-Header (HSTS, Frame-Options,
ContentType-Options) und erlaubt nur HTTP/1.1+ mit komprimierten Responses. Das
TLS-Zertifikat wird über `certbot --nginx -d mail-api.schaefer.zone` bezogen und
per systemd-Timer automatisch verlängert. Optional kann eine IP-Whitelist via
`allow`/`deny` ergänzt werden, falls der Zugriff auf bestimmte Agenten-Hosts
eingeschränkt werden soll.

## Datenbank und Backup

Die SQLite-Datenbank liegt unter `/root/mail-api/data/state.db` und ist die
einzige zustandsbehaftete Datei. Sie sollte mindestens stündlich gesichert
werden, idealerweise via `sqlite3 state.db ".backup /backup/state.db.bak"` aus
einem Cron-Job. Das Backup sollte auf einen anderen Host oder an einen
Object-Storage-Sync kopiert werden, um Ransomware-Schutz zu gewährleisten. Im
Disaster-Recovery-Fall genügt es, die `.bak`-Datei zurückzukopieren und den
Service neu zu starten. Das Schema wird beim Start automatisch migriert, falls
Spalten fehlen.

## Health-Check und Monitoring

Der Endpoint `GET /health` liefert `{"status":"ok","ts":<unix>}` und ist
authentifizierungsfrei. Er eignet sich für Uptime-Kuma, Pingdom oder einfache
`curl`-Checks via systemd-Timer. Bei wiederholten 5xx-Antworten sollte der
Service automatisch neu gestartet werden. Die IMAP-Verbindung wird beim Start
aufgebaut und bei Fehlern automatisch reconnected. Wenn der IMAP-Server länger
ausfällt, liefert `/next` saubere 503-Fehler, die ein Monitoring alarmieren
kann. Das Audit-Log erlaubt nachträgliche Analyse, falls ein Agent sich seltsam
verhalten hat.

## Update-Prozess

Updates erfolgen über `git pull origin main && npm install && npm run build &&
systemctl restart ai-mail-api`. Da keine DELETE- oder Batch-Operationen
existieren, sind Updates nicht-destruktiv. Schema-Migrationen laufen beim
Start automatisch und idempotent. Bei größeren Schema-Änderungen sollte
vorher ein Backup der `state.db` erstellt werden. Ein Rollback ist durch
`git checkout <tag>` und erneutes Build möglich. Blue-Green-Deployments sind
auf einem einzelnen VPS nicht vorgesehen, aber durch die kurze Build-Zeit
(<30 s) ist die Downtime vernachlässigbar.

## Docker-Alternative (optional)

Für Tests oder andere Hosts steht ein Dockerfile zur Verfügung, das den
Service auf Port 12800 exposed und `/app/data` als Volume deklariert. Es wird
`node:22-slim` verwendet und das Build erfolgt im Image. Für
Produktiv-Deployments wird das native systemd-Setup empfohlen, weil die
Debug-Möglichkeit von IMAP-Verbindungsfehlern direkter ist. Wer Docker
verwendet, sollte zwingend `restart: unless-stopped` setzen und das
`/app/data`-Volume gegen externe Backups absichern.
