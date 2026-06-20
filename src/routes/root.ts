/**
 * GET /  (root – self-describing landing page, no auth required)
 *
 * The landing page explains every endpoint, what to send, what to expect.
 * This is the only unauthenticated endpoint besides /health and /admin/login.
 */
import type { FastifyInstance } from 'fastify';

const HTML = `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Mail-API · mail-api.schaefer.zone</title>
<style>
  :root { --bg:#0f1115; --fg:#e6e9ef; --muted:#8b94a3; --acc:#7c9cff; --code:#1a1f29; --ok:#4ade80; --warn:#fbbf24; --err:#f87171; }
  * { box-sizing: border-box; }
  body { background: var(--bg); color: var(--fg); font: 15px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; max-width: 980px; margin: 0 auto; padding: 40px 20px; }
  h1 { font-size: 1.9rem; margin: 0 0 6px; }
  h2 { font-size: 1.25rem; margin: 36px 0 12px; color: var(--acc); border-bottom: 1px solid #232834; padding-bottom: 6px; }
  h3 { font-size: 1rem; margin: 22px 0 8px; color: var(--fg); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  p, li { color: var(--fg); }
  code, pre { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  code { background: var(--code); padding: 1px 6px; border-radius: 4px; color: #d6deeb; font-size: 0.92em; }
  pre { background: var(--code); padding: 14px 16px; border-radius: 8px; overflow-x: auto; color: #d6deeb; border: 1px solid #232834; }
  pre code { background: transparent; padding: 0; }
  .muted { color: var(--muted); }
  .method { display: inline-block; min-width: 56px; padding: 2px 8px; border-radius: 4px; font-size: 0.8em; font-weight: 600; text-align: center; }
  .GET { background: #1f3a2a; color: #6ee787; }
  .POST { background: #3a2f1f; color: #ffb45c; }
  .err { color: var(--err); }
  table { width: 100%; border-collapse: collapse; margin: 12px 0; }
  th, td { padding: 8px 12px; text-align: left; border-bottom: 1px solid #1f242f; }
  th { color: var(--muted); font-weight: 600; font-size: 0.85em; text-transform: uppercase; letter-spacing: 0.05em; }
  .badge { display: inline-block; padding: 2px 8px; background: #1a2536; color: var(--acc); border-radius: 4px; font-size: 0.78em; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; }
  @media (max-width: 720px) { .grid { grid-template-columns: 1fr; } }
  .card { background: #161b25; border: 1px solid #232834; border-radius: 8px; padding: 16px 20px; }
  hr { border: 0; border-top: 1px solid #232834; margin: 32px 0; }
</style>
</head>
<body>

<h1>📬 Mail-API</h1>
<p class="muted"><code>mail-api.schaefer.zone</code> &nbsp;·&nbsp; Strict Mail API for the AI agent &nbsp;·&nbsp; Status: <span style="color:var(--ok)">online</span></p>

<div class="card" style="margin:20px 0">
<strong>Purpose:</strong> Dieser Endpunkt erlaubt einer KI das Lesen und Verschieben von E-Mails aus
dem Postfach <code>michael@schaefer.zone</code>. Es gelten strenge Regeln:
<ul>
  <li>Es wird <strong>immer nur eine Mail</strong> gleichzeitig geliefert.</li>
  <li>Dieselbe Mail bleibt aktiv, bis sie verschoben oder übersprungen wurde – <code>/next</code> liefert dann nicht das Nächste, sondern die gleiche Mail zurück (mit Status 409).</li>
  <li>Es werden <strong>keine Mails jünger als 10 Stunden</strong> ausgeliefert (konfigurierbar).</li>
  <li><strong>Übersprungene Mails sind gesperrt</strong>, bis sie im Admin-Bereich freigegeben werden.</li>
  <li>Es gibt <strong>kein Löschen, kein Versenden, keine Batch-Verarbeitung</strong>.</li>
  <li>Alle Aktionen werden im Audit-Log protokolliert.</li>
</ul>
</div>

<h2>Authentication</h2>
<p>Alle Endpunkte außer <code>/</code>, <code>/health</code> und <code>/admin/*</code> erfordern einen Bearer-Token im <code>Authorization</code>-Header:</p>
<pre><code>Authorization: Bearer &lt;API_TOKEN&gt;</code></pre>

<h2>API Endpoints</h2>

<h3><span class="method GET">GET</span>&nbsp; /health</h3>
<p class="muted">No auth. Liveness check.</p>
<pre><code>{ "status": "ok", "ts": 1718880000 }</code></pre>

<h3><span class="method GET">GET</span>&nbsp; /next</h3>
<p>Holt die nächste berechtigte Mail (älter als 10h, nicht geblockt), lockt sie und liefert die <strong>vollständige Mail</strong> (Headers + Body) zurück.</p>
<p><strong>Wenn bereits eine Mail gelockt ist:</strong> liefert <code>200 OK</code> mit derselben bereits gelockten Mail zurück (zusätzlich Feld <code>"lock_reissued": true</code>). <code>/next</code> rückt also <em>niemals</em> vor, solange die alte Mail nicht per <code>/move</code> oder <code>/skip</code> abgearbeitet wurde. Ein abgestürzter Client kann somit einfach <code>/next</code> erneut aufrufen.</p>
<p class="muted">Der 5-Minuten-Auto-Release greift nur, falls der Server selbst abstirbt oder der Client gar nicht mehr antwortet.</p>
<pre><code>// 200 OK (neue Mail gelockt)
{
  "uid": 87951,
  "uidvalidity": 1730000000,
  "folder": "INBOX",
  "from": { "name": "GitLab", "addr": "gitlab@mg.gitlab.com" },
  "to": [{ "name": null, "addr": "michael@schaefer.zone" }],
  "cc": [],
  "subject": "SessionVault | Successful pipeline...",
  "date": "2026-06-20T09:37:00.000Z",
  "message_id": "&lt;...&gt;",
  "in_reply_to": null,
  "headers": { ... },
  "body": { "text": "Plain text body", "html": "&lt;html&gt;...&lt;/html&gt;" },
  "attachments": [
    { "filename": "invoice.pdf", "mime": "application/pdf", "size": 124356, "content_id": null }
  ],
  "has_attachment": true,
  "flags": [],
  "locked_at": 1718880000,
  "expires_at": 1718880300,
  "lock_reissued": false
}

// 200 OK (Lock bereits aktiv – gleiche Mail erneut)
{ ...gleiche Struktur..., "lock_reissued": true }

// 404 Not Found
{ "error": "no_eligible_mail", "message": "Keine berechtigte Mail gefunden." }</code></pre>

<h3><span class="method GET">GET</span>&nbsp; /current</h3>
<p>Liefert die aktuell gelockte Mail erneut (oder <code>404</code> falls keine aktiv).</p>

<h3><span class="method GET">GET</span>&nbsp; /current/attachments/:index</h3>
<p>Liefert den Anhang mit Index <code>:index</code> (0-basiert) der aktuell gelockten Mail als Binary-Stream mit passenden <code>Content-Type</code>- und <code>Content-Disposition</code>-Headern.</p>

<h3><span class="method POST">POST</span>&nbsp; /move</h3>
<p>Verschiebt die aktuell gelockte Mail in den angegebenen AI-Subordner und hebt den Lock auf.</p>
<pre><code>// Request body
{ "to": "AI.Aufbewahren.Kaeufe" }

// 200 OK
{ "status": "moved", "uid": 87951, "from": "INBOX", "to": "AI.Aufbewahren.Kaeufe" }

// 400 (Target nicht erlaubt)
{ "error": "invalid_target", "message": "Target muss mit 'AI.' beginnen." }

// 409 (kein aktiver Lock)
{ "error": "no_active_lock" }</code></pre>

<h3><span class="method POST">POST</span>&nbsp; /skip</h3>
<p>Überspringt die aktuell gelockte Mail. <strong>Pflichtfelder:</strong> reason und category. Die Mail wird dauerhaft geblockt, bis ein Admin sie freigibt.</p>
<pre><code>// Request body
{
  "reason": "Mail enthält Passwort-Reset-Link – kann nicht beurteilen ob Phishing.",
  "category": "uncertain_security",   // uncertain_security | private_sensitive | needs_human | spam_suspect | other
  "confidence": 0.3                    // optional 0.0–1.0
}

// 200 OK
{ "status": "skipped", "uid": 87951, "blocked_until": "admin_release" }

// 400 (reason/category fehlen)
{ "error": "missing_fields", "fields": ["reason", "category"] }</code></pre>

<h3><span class="method GET">GET</span>&nbsp; /folders</h3>
<p>Listet alle AI-Subordner auf (nur AI.*, nichts anderes).</p>
<pre><code>{
  "folders": [
    { "path": "AI.Spam", "name": "Spam", "special": null },
    { "path": "AI.WICHTIG.Persoenlich", "name": "Persoenlich", "special": null }
  ],
  "count": 15
}</code></pre>

<h3><span class="method POST">POST</span>&nbsp; /folders</h3>
<p>Legt einen neuen AI-Subordner an. Blockt bei Überschreitung von 30 direkten Subordnern.</p>
<pre><code>// Request body
{ "name": "AI.Aufbewahren.XYZ" }

// 200 OK
{ "status": "created", "path": "AI.Aufbewahren.XYZ" }

// 400 (Max überschritten)
{ "error": "max_subfolders_reached", "current": 30, "max": 30 }</code></pre>

<h3><span class="method POST">POST</span>&nbsp; /restructure-request</h3>
<p>Stellt einen Antrag auf Ordner-Umstrukturierung (rename/merge/delete). Wird im Admin-Bereich entschieden.</p>
<pre><code>// Request body
{
  "action": "rename",   // rename | merge | delete
  "from": "AI.Aufbewahren.Kaeufe",
  "to": "AI.Aufbewahren.Bestellungen",
  "reason": "Besserer Standardbegriff"
}

// 200 OK
{ "status": "request_submitted", "id": 14 }</code></pre>

<h3><span class="method GET">GET</span>&nbsp; /audit</h3>
<p>Liefert die letzten Audit-Einträge (read-only).</p>
<p class="muted">Query-Parameter: <code>?limit=200</code>, <code>?since=1718870000</code> (Unix-Sekunden).</p>

<hr>

<h2>Admin UI</h2>
<p>Der Admin-Bereich ist unter <a href="/admin"><code>/admin</code></a> erreichbar und benötigt ein separates Passwort (Session-Cookie). Er bietet:</p>
<ul>
  <li>Dashboard mit aktueller gelockter Mail</li>
  <li>Verwaltung geblockter Mails (freigeben / archivieren / löschen)</li>
  <li>Umstrukturierungs-Anträge genehmigen / ablehnen</li>
  <li>Audit-Log einsehen</li>
  <li>Settings (MIN_AGE_HOURS, MAX_SUBFOLDERS, LOCK_TIMEOUT_MIN)</li>
</ul>

<hr>

<h2>Beispiel-Workflow eines AI-Agents</h2>
<pre><code># 1. Nächste Mail holen
curl -H "Authorization: Bearer $TOKEN" \\
     https://mail-api.schaefer.zone/next

# 2. Falls lock_reissued=true (Lock war noch aktiv): dieselbe Mail erneut
#    Einfach weiterarbeiten – kein Warten nötig.
curl -H "Authorization: Bearer $TOKEN" \\
     https://mail-api.schaefer.zone/current

# 3. Falls Anhang vorhanden, gezielt laden
curl -H "Authorization: Bearer $TOKEN" \\
     https://mail-api.schaefer.zone/current/attachments/0 -o file.pdf

# 4. Entscheiden: verschieben oder überspringen
curl -X POST -H "Authorization: Bearer $TOKEN" \\
     -H "Content-Type: application/json" \\
     -d '{"to":"AI.Aufbewahren.Kaeufe"}' \\
     https://mail-api.schaefer.zone/move

# ODER
curl -X POST -H "Authorization: Bearer $TOKEN" \\
     -H "Content-Type: application/json" \\
     -d '{"reason":"Unklar","category":"needs_human","confidence":0.2}' \\
     https://mail-api.schaefer.zone/skip

# 5. Nächste Mail (erst jetzt möglich)
curl -H "Authorization: Bearer $TOKEN" https://mail-api.schaefer.zone/next
</code></pre>

<hr>
<p class="muted">© 2026 Michael Schäfer · Hosted on vps1.schaefer.zone · Source: /root/2026-06_ai-mail/api/</p>

</body>
</html>`;

export default async function (app: FastifyInstance) {
  app.get('/', async (_req, reply) => {
    reply.type('text/html').send(HTML);
  });
}
