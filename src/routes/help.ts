import type { FastifyInstance } from 'fastify';

const HELP_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>📧 Mail API · Help</title>
<style>
  :root { --bg:#0f1115; --fg:#e6e9ef; --muted:#8b94a3; --acc:#7c9cff; --acc2:#4ade80; --warn:#fbbf24; --err:#f87171; --code:#1a1f29; }
  * { box-sizing: border-box; }
  body { background: var(--bg); color: var(--fg); font: 15px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; max-width: 1100px; margin: 0 auto; padding: 40px 20px; }
  h1 { font-size: 2rem; margin: 0 0 8px; }
  h2 { font-size: 1.3rem; margin: 32px 0 12px; color: var(--acc); border-bottom: 1px solid #232834; padding-bottom: 6px; }
  h3 { font-size: 1rem; margin: 24px 0 8px; color: var(--fg); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  code, pre { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  code { background: var(--code); padding: 2px 6px; border-radius: 4px; color: #d6deeb; font-size: 0.92em; }
  pre { background: var(--code); padding: 16px; border-radius: 8px; overflow-x: auto; border: 1px solid #232834; }
  pre code { background: transparent; padding: 0; }
  .warn { border-left: 4px solid var(--warn); padding: 12px 16px; background: rgba(251,191,36,0.08); border-radius: 0 8px 8px 0; margin: 16px 0; }
  .ok { border-left: 4px solid var(--acc2); padding: 12px 16px; background: rgba(74,222,128,0.08); border-radius: 0 8px 8px 0; margin: 16px 0; }
  .err { border-left: 4px solid var(--err); padding: 12px 16px; background: rgba(248,113,113,0.08); border-radius: 0 8px 8px 0; margin: 16px 0; }
  table { width: 100%; border-collapse: collapse; margin: 12px 0; }
  th, td { padding: 8px 12px; text-align: left; border-bottom: 1px solid #1f242f; }
  th { color: var(--muted); font-weight: 600; font-size: 0.85em; text-transform: uppercase; letter-spacing: 0.05em; }
  .method { display: inline-block; min-width: 56px; padding: 2px 8px; border-radius: 4px; font-size: 0.8em; font-weight: 600; text-align: center; }
  .GET { background: #1f3a2a; color: #6ee787; }
  .POST { background: #3a2f1f; color: #ffb45c; }
  .DELETE { background: #3a1a1a; color: #f87171; }
  .muted { color: var(--muted); }
  a { color: var(--acc); }
</style>
</head>
<body>

<h1>📧 Mail API · Help</h1>
<p class="muted">Strict Mail API for AI agent - read & move only</p>

<div class="warn">
<strong>⚠️ Important:</strong> This API uses <strong>Single-Lock semantics</strong>.<br>
<code>GET /next</code> acquires a lock on the oldest eligible mail (min 10h old).<br>
<code>POST /move</code> releases the lock and moves the mail.<br>
You can only have <strong>ONE</strong> mail locked at a time.
</div>

<h2>Authentication</h2>
<p>All routes (except <code>/</code>, <code>/help</code>, <code>/health</code>) require:</p>
<pre><code>Authorization: Bearer &lt;API_TOKEN&gt;</code></pre>

<h2>Mail Processing Endpoints</h2>
<table>
  <tr><th>Method</th><th>Path</th><th>Description</th></tr>
  <tr><td><span class="method GET">GET</span></td><td><code>/next</code></td><td>Get next eligible mail (oldest, 10h+ old) - acquires lock</td></tr>
  <tr><td><span class="method GET">GET</span></td><td><code>/current</code></td><td>Re-fetch currently locked mail</td></tr>
  <tr><td><span class="method GET">GET</span></td><td><code>/current/attachments/:index</code></td><td>Stream attachment by index</td></tr>
  <tr><td><span class="method POST">POST</span></td><td><code>/move</code></td><td>Move currently locked mail to folder (releases lock)</td></tr>
  <tr><td><span class="method POST">POST</span></td><td><code>/skip</code></td><td>Skip & block currently locked mail (releases lock)</td></tr>
</table>

<h3>Quick Start: Process a Mail</h3>
<pre><code># 1. Get next mail (locks it)
curl -H "Authorization: Bearer $TOKEN" \\
  https://mail-api.schaefer.zone/next

# Response: {mail: {uid, subject, from, body, ...}, locked: true}

# 2. Move it to a folder
curl -X POST -H "Authorization: Bearer $TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{"folder":"AI.Aufbewahren.Rechnungen"}' \\
  https://mail-api.schaefer.zone/move</code></pre>

<h2>Folder Management</h2>
<table>
  <tr><th>Method</th><th>Path</th><th>Description</th></tr>
  <tr><td><span class="method GET">GET</span></td><td><code>/folders</code></td><td>List all AI.* folders</td></tr>
  <tr><td><span class="method POST">POST</span></td><td><code>/folders</code></td><td>Create new AI.* subfolder</td></tr>
  <tr><td><span class="method POST">POST</span></td><td><code>/restructure-request</code></td><td>Submit rename/merge/delete request</td></tr>
  <tr><td><span class="method GET">GET</span></td><td><code>/audit</code></td><td>Audit log of all moves</td></tr>
</table>

<h2>Learned Rules (Spam Detection)</h2>
<table>
  <tr><th>Method</th><th>Path</th><th>Description</th></tr>
  <tr><td><span class="method GET">GET</span></td><td><code>/learned</code></td><td>List all learned rules</td></tr>
  <tr><td><span class="method POST">POST</span></td><td><code>/learned</code></td><td>Add/update rule</td></tr>
  <tr><td><span class="method DELETE">DELETE</span></td><td><code>/learned</code></td><td>Delete rule</td></tr>
  <tr><td><span class="method GET">GET</span></td><td><code>/learned/spam-link-hosts</code></td><td>Spam link-host blacklist</td></tr>
  <tr><td><span class="method POST">POST</span></td><td><code>/learned/spam-link-hosts</code></td><td>Add host to blacklist</td></tr>
  <tr><td><span class="method DELETE">DELETE</span></td><td><code>/learned/spam-link-hosts/:host</code></td><td>Remove host</td></tr>
  <tr><td><span class="method GET">GET</span></td><td><code>/learned/counter</code></td><td>Processing counter</td></tr>
  <tr><td><span class="method POST">POST</span></td><td><code>/learned/counter</code></td><td>Set counter</td></tr>
  <tr><td><span class="method POST">POST</span></td><td><code>/learned/counter/increment</code></td><td>Increment counter</td></tr>
  <tr><td><span class="method GET">GET</span></td><td><code>/learned/knowledge</code></td><td>Knowledge base</td></tr>
  <tr><td><span class="method POST">POST</span></td><td><code>/learned/knowledge</code></td><td>Set knowledge</td></tr>
  <tr><td><span class="method POST">POST</span></td><td><code>/learned/knowledge/append</code></td><td>Append to knowledge</td></tr>
</table>

<h2>Ask/Answer (LLM Questions to Human)</h2>
<p>When the LLM is unsure how to classify a mail, it can ask the human.</p>
<table>
  <tr><th>Method</th><th>Path</th><th>Description</th></tr>
  <tr><td><span class="method POST">POST</span></td><td><code>/ask</code></td><td>Submit question about current mail</td></tr>
  <tr><td><span class="method GET">GET</span></td><td><code>/pending-questions</code></td><td>List pending questions</td></tr>
  <tr><td><span class="method GET">GET</span></td><td><code>/answer/:id</code></td><td>Get answer for question</td></tr>
  <tr><td><span class="method POST">POST</span></td><td><code>/answer/:id</code></td><td>Submit answer</td></tr>
</table>

<h2>Admin UI</h2>
<p>Cookie-based admin interface at <code>/admin/*</code> (separate from API auth).</p>

<h2>AI Folder Structure</h2>
<pre><code>AI.Spam                              (deleted after 30 days)
AI.Aufbewahren.Kaeufe                (purchases)
AI.Aufbewahren.Rechnungen            (invoices)
AI.Aufbewahren.Server                (server-related)
AI.Aufbewahren.Inkasso               (debt collection)
AI.Aufbewahren.Vertraege             (contracts)
AI.WICHTIG.Persoenlich               (personal important)
AI.WICHTIG.ServerMonitoring          (server monitoring)
AI.WICHTIG.Sicherheit                (security alerts)
AI.WICHTIG.Gesundheit                (health)
AI.WICHTIG.Jobs                      (job-related)
AI.WICHTIG.Akten                     (legal files)
AI.Papierkorb                        (trash - newsletters, marketing)</code></pre>

<h2>Public Endpoints (no auth)</h2>
<table>
  <tr><th>Method</th><th>Path</th><th>Description</th></tr>
  <tr><td><span class="method GET">GET</span></td><td><code>/</code></td><td>Landing page</td></tr>
  <tr><td><span class="method GET">GET</span></td><td><code>/help</code></td><td>This page</td></tr>
  <tr><td><span class="method GET">GET</span></td><td><code>/help?format=text</code></td><td>Plain text version</td></tr>
  <tr><td><span class="method GET">GET</span></td><td><code>/help?format=json</code></td><td>JSON version</td></tr>
  <tr><td><span class="method GET">GET</span></td><td><code>/health</code></td><td>Liveness check</td></tr>
</table>

<h2>Typical Workflow</h2>
<ol>
  <li><code>GET /next</code> - Get oldest eligible mail (acquires lock)</li>
  <li>Analyze mail (use LLM, check learned rules)</li>
  <li>If unsure: <code>POST /ask</code> - Ask human</li>
  <li><code>POST /move</code> - Move to appropriate AI.* folder</li>
  <li>Update rules: <code>POST /learned</code></li>
  <li>Repeat</li>
</ol>

<p class="muted" style="margin-top: 60px; padding-top: 20px; border-top: 1px solid #232834;">
📧 Mail API · Built by Super Z (Z.ai) for Michael Schäfer · 2026
</p>

</body>
</html>`;

const HELP_TEXT = `# Mail API - Help

Strict Mail API for AI agent - read & move only.

## IMPORTANT: Single-Lock Semantics
- GET /next acquires a lock on the oldest eligible mail (min 10h old)
- POST /move releases the lock and moves the mail
- Only ONE mail locked at a time

## Auth
Authorization: Bearer <API_TOKEN>

## Mail Processing
- GET /next - Get next eligible mail (acquires lock)
- GET /current - Re-fetch currently locked mail
- GET /current/attachments/:index - Stream attachment
- POST /move - Move currently locked mail (releases lock)
- POST /skip - Skip & block currently locked mail

## Folder Management
- GET /folders - List AI.* folders
- POST /folders - Create new AI.* subfolder
- POST /restructure-request - Submit rename/merge/delete
- GET /audit - Audit log

## Learned Rules (Spam Detection)
- GET /learned - List rules
- POST /learned - Add/update rule
- DELETE /learned - Delete rule
- GET /learned/spam-link-hosts - Blacklist
- POST /learned/spam-link-hosts - Add host
- DELETE /learned/spam-link-hosts/:host - Remove host
- GET /learned/counter - Counter
- POST /learned/counter - Set
- POST /learned/counter/increment - Increment
- GET /learned/knowledge - Knowledge base
- POST /learned/knowledge - Set
- POST /learned/knowledge/append - Append

## Ask/Answer (LLM <-> Human)
- POST /ask - Submit question
- GET /pending-questions - List pending
- GET /answer/:id - Get answer
- POST /answer/:id - Submit answer

## Admin UI
Cookie-based at /admin/* (separate auth)

## AI Folder Structure
AI.Spam, AI.Aufbewahren.{Kaeufe,Rechnungen,Server,Inkasso,Vertraege},
AI.WICHTIG.{Persoenlich,ServerMonitoring,Sicherheit,Gesundheit,Jobs,Akten},
AI.Papierkorb

## Public (no auth)
- GET / - Landing page
- GET /help - This page
- GET /help?format=text - Plain text
- GET /help?format=json - JSON
- GET /health - Liveness

## Typical Workflow
1. GET /next - Get mail (lock)
2. Analyze (LLM, learned rules)
3. If unsure: POST /ask - Ask human
4. POST /move - Move to AI.* folder
5. POST /learned - Update rules
6. Repeat
`;

const HELP_JSON = {
  service: 'Mail API',
  version: '1.0.0',
  description: 'Strict Mail API for AI agent - read & move only',
  base_url: 'https://mail-api.schaefer.zone',
  auth: { type: 'Bearer', header: 'Authorization: Bearer <API_TOKEN>' },
  important: 'Single-Lock: only one mail locked at a time. /next locks, /move releases.',
  endpoints: {
    mail_processing: [
      { method: 'GET', path: '/next', description: 'Get next eligible mail (acquires lock)' },
      { method: 'GET', path: '/current', description: 'Re-fetch locked mail' },
      { method: 'GET', path: '/current/attachments/:index', description: 'Stream attachment' },
      { method: 'POST', path: '/move', description: 'Move mail (releases lock)' },
      { method: 'POST', path: '/skip', description: 'Skip & block mail' }
    ],
    folders: [
      { method: 'GET', path: '/folders', description: 'List AI.* folders' },
      { method: 'POST', path: '/folders', description: 'Create subfolder' },
      { method: 'POST', path: '/restructure-request', description: 'Rename/merge/delete' },
      { method: 'GET', path: '/audit', description: 'Audit log' }
    ],
    learned_rules: [
      { method: 'GET', path: '/learned', description: 'List rules' },
      { method: 'POST', path: '/learned', description: 'Add/update rule' },
      { method: 'DELETE', path: '/learned', description: 'Delete rule' },
      { method: 'GET', path: '/learned/spam-link-hosts', description: 'Blacklist' },
      { method: 'POST', path: '/learned/spam-link-hosts', description: 'Add host' },
      { method: 'DELETE', path: '/learned/spam-link-hosts/:host', description: 'Remove host' },
      { method: 'GET', path: '/learned/counter', description: 'Counter' },
      { method: 'POST', path: '/learned/counter', description: 'Set' },
      { method: 'POST', path: '/learned/counter/increment', description: 'Increment' },
      { method: 'GET', path: '/learned/knowledge', description: 'Knowledge' },
      { method: 'POST', path: '/learned/knowledge', description: 'Set' },
      { method: 'POST', path: '/learned/knowledge/append', description: 'Append' }
    ],
    ask_answer: [
      { method: 'POST', path: '/ask', description: 'Submit question' },
      { method: 'GET', path: '/pending-questions', description: 'List pending' },
      { method: 'GET', path: '/answer/:id', description: 'Get answer' },
      { method: 'POST', path: '/answer/:id', description: 'Submit answer' }
    ],
    public: [
      { method: 'GET', path: '/', description: 'Landing page' },
      { method: 'GET', path: '/help', description: 'This documentation' },
      { method: 'GET', path: '/health', description: 'Liveness check' }
    ]
  },
  folder_structure: [
    'AI.Spam', 'AI.Papierkorb',
    'AI.Aufbewahren.{Kaeufe,Rechnungen,Server,Inkasso,Vertraege}',
    'AI.WICHTIG.{Persoenlich,ServerMonitoring,Sicherheit,Gesundheit,Jobs,Akten}'
  ],
  typical_workflow: [
    '1. GET /next - Get mail (lock)',
    '2. Analyze (LLM, learned rules)',
    '3. If unsure: POST /ask',
    '4. POST /move - Move to folder',
    '5. POST /learned - Update rules',
    '6. Repeat'
  ]
};

export default async function (app: FastifyInstance) {
  app.get('/help', async (req: any, reply) => {
    if (req.query?.format === 'json') {
      return reply.send(HELP_JSON);
    }
    if (req.query?.format === 'text') {
      return reply.type('text/plain').send(HELP_TEXT);
    }
    reply.type('text/html').send(HELP_HTML);
  });
}
