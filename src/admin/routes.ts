/**
 * Admin routes – minimal server-rendered HTML with HTMX.
 * Session-cookie based auth.
 */
import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { safeEqual, getAdminPassword } from '../lib/auth.js';
import { audit, listAudit } from '../lib/audit.js';
import { listBlocked, releaseBlocked, resolveBlocked } from '../lib/blocked.js';
import { getCurrentLock, clearLock } from '../lib/lock.js';
import { getSettings, updateSetting } from '../lib/settings.js';
import { listPendingQuestions, answerQuestion } from '../lib/questions.js';
import db from '../db/index.js';

const SESSION_COOKIE = 'ai_mail_admin';
const SESSION_TTL_SEC = 8 * 3600;

function renderShell(title: string, body: string): string {
  return `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Mail-API Admin</title>
<script src="https://unpkg.com/htmx.org@1.9.12"></script>
<style>
  :root { --bg:#0f1115; --fg:#e6e9ef; --muted:#8b94a3; --acc:#7c9cff; --code:#1a1f29; --ok:#4ade80; --warn:#fbbf24; --err:#f87171; }
  * { box-sizing: border-box; }
  body { background: var(--bg); color: var(--fg); font: 14px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; margin: 0; }
  nav { background: #161b25; padding: 14px 24px; border-bottom: 1px solid #232834; display: flex; gap: 20px; align-items: center; }
  nav a { color: var(--muted); text-decoration: none; font-size: 0.92em; }
  nav a:hover, nav a.active { color: var(--acc); }
  nav .title { color: var(--fg); font-weight: 600; margin-right: auto; }
  main { max-width: 1100px; margin: 0 auto; padding: 24px; }
  h1 { font-size: 1.4rem; margin: 0 0 16px; }
  h2 { font-size: 1.05rem; margin: 24px 0 10px; color: var(--acc); }
  .card { background: #161b25; border: 1px solid #232834; border-radius: 8px; padding: 16px 20px; margin-bottom: 16px; }
  .card.warn { border-color: #4a3a1a; }
  .card.err  { border-color: #4a1a1a; }
  .card.ok   { border-color: #1a3a26; }
  table { width: 100%; border-collapse: collapse; }
  th, td { padding: 8px 10px; text-align: left; border-bottom: 1px solid #1f242f; font-size: 0.9em; vertical-align: top; }
  th { color: var(--muted); font-weight: 600; text-transform: uppercase; font-size: 0.78em; letter-spacing: 0.04em; }
  code { background: var(--code); padding: 1px 6px; border-radius: 4px; color: #d6deeb; font-size: 0.9em; }
  pre { background: var(--code); padding: 12px 14px; border-radius: 6px; overflow-x: auto; color: #d6deeb; }
  button, .btn { background: var(--acc); color: #0a0c10; border: none; padding: 6px 12px; border-radius: 4px; font-weight: 600; cursor: pointer; font-size: 0.85em; text-decoration: none; }
  button.danger, .btn.danger { background: var(--err); }
  button.secondary, .btn.secondary { background: #2a3142; color: var(--fg); }
  input[type=text], input[type=password], input[type=number] { background: var(--code); color: var(--fg); border: 1px solid #232834; padding: 6px 10px; border-radius: 4px; font: inherit; width: 100%; }
  textarea { background: var(--code); color: var(--fg); border: 1px solid #232834; padding: 6px 10px; border-radius: 4px; font: inherit; width: 100%; min-height: 60px; }
  .muted { color: var(--muted); }
  .row { display: flex; gap: 10px; align-items: center; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 4px; font-size: 0.76em; background: #2a3142; color: var(--fg); }
  .badge.warn { background: #4a3a1a; color: var(--warn); }
  .badge.err  { background: #4a1a1a; color: var(--err); }
  .badge.ok   { background: #1a3a26; color: var(--ok); }
</style>
</head>
<body>
<nav>
  <span class="title">📬 Mail-API Admin</span>
  <a href="/admin/">Dashboard</a>
  <a href="/admin/questions">Fragen</a>
  <a href="/admin/blocked">Blocked</a>
  <a href="/admin/restructure">Anträge</a>
  <a href="/admin/audit">Audit</a>
  <a href="/admin/settings">Settings</a>
  <a href="/admin/logout" style="color:var(--err)">Logout</a>
</nav>
<main>
${body}
</main>
</body>
</html>`;
}

const adminPlugin: FastifyPluginAsync = async (app) => {

  // GET /admin/login
  app.get('/login', async (_req, reply) => {
    if (!getAdminPassword()) {
      return reply.type('text/html').send(renderShell('Login', `
        <div class="card err">ADMIN_PASSWORD ist nicht gesetzt. Server-Admin muss .env prüfen.</div>
      `));
    }
    return reply.type('text/html').send(renderShell('Login', `
      <form method="POST" action="/admin/login" style="max-width:360px">
        <h2>Admin-Login</h2>
        <input type="password" name="password" placeholder="Passwort" autofocus required>
        <button style="margin-top:10px">Anmelden</button>
      </form>
    `));
  });

  // POST /admin/login
  app.post('/login', async (req, reply) => {
    const password = (req.body as any)?.password as string;
    if (!password || !safeEqual(password, getAdminPassword())) {
      audit({ action: 'admin_login', client_ip: req.ip, reason: 'failed' });
      return reply.code(401).type('text/html').send(renderShell('Login', `
        <div class="card err">Falsches Passwort.</div>
        <form method="POST" action="/admin/login" style="max-width:360px">
          <input type="password" name="password" placeholder="Passwort" autofocus required>
          <button style="margin-top:10px">Anmelden</button>
        </form>
      `));
    }
    reply.setCookie(SESSION_COOKIE, 'admin', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      path: '/admin',
      maxAge: SESSION_TTL_SEC,
    });
    audit({ action: 'admin_login', client_ip: req.ip, reason: 'ok' });
    return reply.redirect('/admin/', 303);
  });

  // GET /admin/logout
  app.get('/logout', async (_req, reply) => {
    reply.clearCookie(SESSION_COOKIE, { path: '/admin' });
    return reply.redirect('/admin/login', 303);
  });

  // Auth guard for all other /admin/* routes
  app.addHook('onRequest', async (req, reply) => {
    if (req.url === '/admin/login' || req.url.startsWith('/admin/login?')) return;
    const cookie = (req as any).cookies?.[SESSION_COOKIE];
    if (cookie !== 'admin') {
      return reply.redirect('/admin/login', 303);
    }
  });

  // GET /admin/  (dashboard)
  app.get('/', async (_req, reply) => {
    const lock = getCurrentLock();
    const blocked = listBlocked(5);
    const pendingQuestions = listPendingQuestions();
    const pendingReq = db.prepare("SELECT * FROM restructure_requests WHERE status='pending' ORDER BY created_at DESC LIMIT 5").all();
    const lockBlock = lock
      ? `<div class="card warn">
          <h2>⚠ Aktuell gelockte Mail</h2>
          <p><strong>Subject:</strong> ${escapeHtml(lock.subject || '(leer)')}</p>
          <p><strong>From:</strong> ${escapeHtml(lock.from_addr || '')}</p>
          <p><strong>UID:</strong> ${lock.uid} · <strong>Folder:</strong> ${escapeHtml(lock.folder)}</p>
          <p><strong>Locked at:</strong> ${new Date(lock.locked_at * 1000).toISOString()} · <strong>Expires:</strong> ${new Date(lock.expires_at * 1000).toISOString()}</p>
          <form method="POST" action="/admin/release-lock" style="margin-top:10px">
            <button class="danger" type="submit">Lock sofort freigeben</button>
          </form>
        </div>`
      : `<div class="card ok"><h2>Kein aktiver Lock</h2><p>Agent kann <code>/next</code> aufrufen.</p></div>`;

    const questionsBlock = pendingQuestions.length
      ? `<div class="card warn"><h2>❓ Offene Rückfragen (${pendingQuestions.length})</h2>
          <table><tr><th>UID</th><th>Frage</th><th>Subject</th><th>Seit</th></tr>
          ${pendingQuestions.slice(0,5).map((q: any) => `<tr><td>${q.uid}</td><td>${escapeHtml((q.question||'').slice(0,80))}</td><td>${escapeHtml((q.subject||'').slice(0,60))}</td><td>${new Date(q.created_at*1000).toISOString().slice(0,19)}</td></tr>`).join('')}
          </table><p style="margin-top:10px"><a class="btn" href="/admin/questions">Alle beantworten</a></p></div>`
      : '<div class="card ok"><h2>Keine offenen Rückfragen</h2></div>';

    const blockedBlock = blocked.length
      ? `<div class="card"><h2>Blockierte Mails (letzte ${blocked.length})</h2>
          <table><tr><th>UID</th><th>Subject</th><th>Category</th><th>Seit</th></tr>
          ${blocked.map((b: any) => `<tr><td>${b.uid}</td><td>${escapeHtml(b.subject||'')}</td><td><span class="badge warn">${b.category}</span></td><td>${new Date(b.blocked_at*1000).toISOString()}</td></tr>`).join('')}
          </table><p style="margin-top:10px"><a class="btn secondary" href="/admin/blocked">Alle anzeigen</a></p></div>`
      : '';

    const reqBlock = pendingReq.length
      ? `<div class="card"><h2>Offene Umstrukturierungs-Anträge (${pendingReq.length})</h2>
          <table><tr><th>ID</th><th>Action</th><th>From → To</th><th>Reason</th></tr>
          ${pendingReq.map((r: any) => `<tr><td>#${r.id}</td><td>${r.action}</td><td>${escapeHtml(r.from_folder||'')} → ${escapeHtml(r.to_folder||'')}</td><td>${escapeHtml(r.reason||'')}</td></tr>`).join('')}
          </table><p style="margin-top:10px"><a class="btn secondary" href="/admin/restructure">Alle anzeigen</a></p></div>`
      : '';

    return reply.type('text/html').send(renderShell('Dashboard', lockBlock + questionsBlock + blockedBlock + reqBlock));
  });

  // POST /admin/release-lock
  app.post('/release-lock', async (req, reply) => {
    const lock = getCurrentLock();
    if (lock) {
      clearLock();
      audit({ action: 'lock_auto_release', uid: lock.uid, folder: lock.folder, reason: 'admin_manual', client_ip: req.ip });
    }
    return reply.redirect('/admin/', 303);
  });

  // GET /admin/questions  (list all pending questions + bulk-answer form)
  app.get('/questions', async (_req, reply) => {
    const all = listPendingQuestions();
    const body = `
      <h1>Offene Rückfragen (${all.length})</h1>
      <p class="muted">Der Agent hat zu diesen Mails eine Rückfrage gestellt. Beantworte sie hier
      (mehrere gleichzeitig möglich – schreibe in jedes Textfeld eine Antwort und klicke unten auf
      "Alle Antworten absenden"). Die jeweilige Mail wird danach bei /next wieder ausgeliefert,
      gemeinsam mit deiner Antwort.</p>
      ${all.length === 0 ? '<p>Keine offenen Rückfragen.</p>' : `
      <form method="POST" action="/admin/questions/bulk">
        ${all.map((q: any) => `
          <div class="card" style="margin-bottom:12px">
            <p><strong>Frage:</strong> ${escapeHtml(q.question)}</p>
            <p class="muted">Gestellt: ${new Date(q.created_at*1000).toISOString().slice(0,19)}
               · UID: ${q.uid}
               · <a href="/answer/${q.question_id}" target="_blank">Einzel-Antwort-Seite</a></p>
            ${q.subject ? `<p><strong>Betreff:</strong> ${escapeHtml(q.subject)}</p>` : ''}
            ${q.from_addr ? `<p><strong>Von:</strong> ${escapeHtml(q.from_addr)}</p>` : ''}
            <textarea name="answer_${q.question_id}" rows="3"
                      placeholder="z.B. AI.Aufbewahren.Kaeufe – oder: ja, kenne ich – oder: Spam"
                      style="margin-top:6px"></textarea>
          </div>
        `).join('')}
        <button type="submit" style="margin-top:8px">Alle Antworten absenden</button>
      </form>`}
    `;
    return reply.type('text/html').send(renderShell('Fragen', body));
  });

  // POST /admin/questions/bulk  (submit multiple answers at once)
  app.post('/questions/bulk', async (req, reply) => {
    const body = req.body as Record<string, string> || {};
    let count = 0;
    for (const [key, answer] of Object.entries(body)) {
      if (!key.startsWith('answer_')) continue;
      const question_id = key.slice('answer_'.length);
      const trimmed = (answer || '').trim();
      if (!trimmed) continue;
      const updated = answerQuestion(question_id, trimmed);
      if (updated) {
        count++;
        audit({
          action: 'admin_action',
          uid: updated.uid,
          reason: `Question answered (bulk): "${updated.question.slice(0,60)}..." → "${trimmed.slice(0,60)}"`,
          client_ip: req.ip,
        });
      }
    }
    return reply.redirect(`/admin/questions?answered=${count}`, 303);
  });

  // GET /admin/blocked
  app.get('/blocked', async (_req, reply) => {
    const all = listBlocked(500);
    const body = `
      <h1>Blockierte Mails (${all.length})</h1>
      <p class="muted">Diese Mails wurden vom Agent übersprungen und sind festgesetzt, bis sie hier freigegeben werden.</p>
      <table>
        <tr><th>UID</th><th>From</th><th>Subject</th><th>Category</th><th>Reason</th><th>Seit</th><th>Aktion</th></tr>
        ${all.map((b: any) => `
          <tr>
            <td>${b.uid}</td>
            <td>${escapeHtml(b.from_addr||'')}</td>
            <td>${escapeHtml((b.subject||'').slice(0,80))}</td>
            <td><span class="badge warn">${b.category}</span></td>
            <td>${escapeHtml((b.reason||'').slice(0,120))}</td>
            <td>${new Date(b.blocked_at*1000).toISOString().slice(0,19)}</td>
            <td>
              <form method="POST" action="/admin/blocked/${b.uidvalidity}/${b.uid}/release" style="display:inline">
                <button>Freigeben</button>
              </form>
              <form method="POST" action="/admin/blocked/${b.uidvalidity}/${b.uid}/archive" style="display:inline">
                <button class="secondary">Archiv</button>
              </form>
            </td>
          </tr>
        `).join('')}
      </table>
    `;
    return reply.type('text/html').send(renderShell('Blocked', body));
  });

  // POST /admin/blocked/:uidvalidity/:uid/:action
  app.post<{ Params: { uidvalidity: string; uid: string; action: string } }>(
    '/blocked/:uidvalidity/:uid/:action',
    async (req, reply) => {
      const uv = parseInt(req.params.uidvalidity, 10);
      const uid = parseInt(req.params.uid, 10);
      const action = req.params.action;
      if (action === 'release') {
        releaseBlocked(uv, uid, 'admin');
        audit({ action: 'admin_action', uid, reason: 'blocked_released', client_ip: req.ip });
      } else if (action === 'archive') {
        resolveBlocked(uv, uid, 'archived');
        audit({ action: 'admin_action', uid, reason: 'blocked_archived', client_ip: req.ip });
      } else {
        return reply.code(400).send({ error: 'unknown_action' });
      }
      return reply.redirect('/admin/blocked', 303);
    });

  // GET /admin/restructure
  app.get('/restructure', async (_req, reply) => {
    const pending = db.prepare("SELECT * FROM restructure_requests WHERE status='pending' ORDER BY created_at DESC").all();
    const decided = db.prepare("SELECT * FROM restructure_requests WHERE status != 'pending' ORDER BY decided_at DESC LIMIT 50").all();
    const body = `
      <h1>Umstrukturierungs-Anträge</h1>
      <h2>Offen (${pending.length})</h2>
      ${pending.length ? `<table>
        <tr><th>ID</th><th>Action</th><th>From → To</th><th>Reason</th><th>Erstellt</th><th>Entscheidung</th></tr>
        ${pending.map((r: any) => `
          <tr>
            <td>#${r.id}</td>
            <td>${r.action}</td>
            <td>${escapeHtml(r.from_folder||'')} → ${escapeHtml(r.to_folder||'')}</td>
            <td>${escapeHtml(r.reason||'')}</td>
            <td>${new Date(r.created_at*1000).toISOString().slice(0,19)}</td>
            <td>
              <form method="POST" action="/admin/restructure/${r.id}/approve" style="display:inline">
                <button>Genehmigen</button>
              </form>
              <form method="POST" action="/admin/restructure/${r.id}/reject" style="display:inline">
                <button class="danger">Ablehnen</button>
              </form>
            </td>
          </tr>
        `).join('')}
      </table>` : '<p class="muted">Keine offenen Anträge.</p>'}
      <h2>Entschieden (letzte 50)</h2>
      ${decided.length ? `<table>
        <tr><th>ID</th><th>Action</th><th>From → To</th><th>Status</th><th>Entschieden</th></tr>
        ${decided.map((r: any) => `
          <tr>
            <td>#${r.id}</td><td>${r.action}</td>
            <td>${escapeHtml(r.from_folder||'')} → ${escapeHtml(r.to_folder||'')}</td>
            <td><span class="badge ${r.status==='approved'?'ok':'err'}">${r.status}</span></td>
            <td>${r.decided_at?new Date(r.decided_at*1000).toISOString().slice(0,19):''}</td>
          </tr>`).join('')}
      </table>` : ''}
    `;
    return reply.type('text/html').send(renderShell('Anträge', body));
  });

  // POST /admin/restructure/:id/approve  or  /reject
  app.post<{ Params: { id: string; decision: string } }>(
    '/restructure/:id/:decision',
    async (req, reply) => {
      const id = parseInt(req.params.id, 10);
      const decision = req.params.decision;
      if (!['approve', 'reject'].includes(decision)) return reply.code(400).send({ error: 'bad_decision' });
      const now = Math.floor(Date.now() / 1000);
      const status = decision === 'approve' ? 'approved' : 'rejected';

      // If approved, perform the rename/merge/delete via IMAP
      let errMsg: string | null = null;
      if (decision === 'approve') {
        const req = db.prepare('SELECT * FROM restructure_requests WHERE id = ?').get(id) as any;
        if (req) {
          try {
            const { performRestructure } = await import('../lib/imap.js');
            await performRestructure(req.action, req.from_folder, req.to_folder);
          } catch (e: any) {
            errMsg = e.message;
          }
        }
      }

      db.prepare(`
        UPDATE restructure_requests SET status = ?, decided_at = ?, decided_by = 'admin'
        WHERE id = ? AND status = 'pending'
      `).run(status, now, id);
      audit({ action: 'admin_action', reason: `restructure_${decision} #${id}${errMsg?` (error: ${errMsg})`:''}`, client_ip: req.ip });
      return reply.redirect('/admin/restructure', 303);
    });

  // GET /admin/audit
  app.get('/audit', async (req, reply) => {
    const limit = Math.min(parseInt((req.query as any).limit as string, 10) || 200, 1000);
    const entries = listAudit(limit);
    const body = `
      <h1>Audit-Log (letzte ${entries.length})</h1>
      <table>
        <tr><th>Time</th><th>Action</th><th>UID</th><th>Folder</th><th>Target</th><th>Reason</th><th>IP</th></tr>
        ${entries.map((e: any) => `
          <tr>
            <td>${new Date(e.ts*1000).toISOString().slice(0,19)}</td>
            <td><code>${e.action}</code></td>
            <td>${e.uid||''}</td>
            <td>${escapeHtml(e.folder||'')}</td>
            <td>${escapeHtml(e.target_folder||'')}</td>
            <td>${escapeHtml((e.reason||'').slice(0,100))}</td>
            <td>${escapeHtml(e.client_ip||'')}</td>
          </tr>
        `).join('')}
      </table>
    `;
    return reply.type('text/html').send(renderShell('Audit', body));
  });

  // GET /admin/settings  + POST /admin/settings
  app.get('/settings', async (_req, reply) => {
    const s = getSettings();
    const body = `
      <h1>Settings</h1>
      <form method="POST" action="/admin/settings" style="max-width:500px">
        <h2>MIN_AGE_HOURS</h2>
        <p class="muted">Mails jünger als X Stunden werden bei <code>/next</code> nicht ausgeliefert.</p>
        <input type="number" name="MIN_AGE_HOURS" value="${s.MIN_AGE_HOURS}" min="0" max="720">
        <h2>MAX_SUBFOLDERS</h2>
        <p class="muted">Maximale Anzahl direkter AI-Subordner (z. B. AI.Aufbewahren, AI.WICHTIG, ...).</p>
        <input type="number" name="MAX_SUBFOLDERS" value="${s.MAX_SUBFOLDERS}" min="1" max="200">
        <h2>LOCK_TIMEOUT_MIN</h2>
        <p class="muted">Auto-Release des Locks nach X Minuten (nur bei Agent-Crash).</p>
        <input type="number" name="LOCK_TIMEOUT_MIN" value="${s.LOCK_TIMEOUT_MIN}" min="1" max="60">
        <div style="margin-top:14px"><button>Speichern</button></div>
      </form>
    `;
    return reply.type('text/html').send(renderShell('Settings', body));
  });

  app.post('/settings', async (req, reply) => {
    const body = req.body as any;
    for (const k of ['MIN_AGE_HOURS', 'MAX_SUBFOLDERS', 'LOCK_TIMEOUT_MIN']) {
      const v = parseInt(body[k], 10);
      if (!isNaN(v)) updateSetting(k as any, v);
    }
    audit({ action: 'admin_action', reason: 'settings_updated', client_ip: req.ip });
    return reply.redirect('/admin/settings', 303);
  });

};

function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export default adminPlugin;
