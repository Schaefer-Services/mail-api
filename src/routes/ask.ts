/**
 * POST /ask          – Agent stellt Rückfrage zu aktuell gelockter Mail
 *                      (blockt Mail + sendet Pushover-Push mit Antwort-Link)
 *
 * GET  /answer/:id   – Anonyme Web-UI (HTML) zum Beantworten der Frage
 * POST /answer/:id   – Antwort absenden
 *
 * GET  /pending-questions – Liste offener Fragen (für Agent)
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  createQuestion, getQuestionById, listPendingQuestions,
  answerQuestion, getAnsweredForUid, consumeAnswer,
} from '../lib/questions.js';
import { getCurrentLock, clearLock } from '../lib/lock.js';
import { blockMail } from '../lib/blocked.js';
import { flagBlocked } from '../lib/imap.js';
import { sendPush, isPushoverConfigured } from '../lib/pushover.js';
import { audit } from '../lib/audit.js';

const AskSchema = z.object({
  question: z.string().min(3).max(2000),
});

const AnswerSchema = z.object({
  answer: z.string().min(1).max(5000),
});

// HTML template for the answer page
function renderAnswerPage(q: any, error?: string, success?: boolean): string {
  const escape = (s: string) => String(s || '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  const created = new Date(q.created_at * 1000).toISOString();
  const answered = q.answered_at ? new Date(q.answered_at * 1000).toISOString() : null;

  let body: string;
  if (success) {
    body = `
      <div class="card ok">
        <h2>✅ Antwort gespeichert</h2>
        <p>Deine Antwort:</p>
        <pre>${escape(q.answer)}</pre>
        <p class="muted">Die Mail wird beim nächsten /next-Aufruf mit deiner Antwort ausgeliefert.</p>
      </div>
    `;
  } else if (q.status === 'answered') {
    body = `
      <div class="card">
        <h2>ℹ️  Bereits beantwortet</h2>
        <p>Diese Frage wurde bereits beantwortet am ${answered}.</p>
        <p>Deine Antwort:</p>
        <pre>${escape(q.answer)}</pre>
      </div>
    `;
  } else if (q.status === 'expired') {
    body = `
      <div class="card">
        <h2>ℹ️  Frage abgelaufen</h2>
        <p>Diese Frage wurde bereits vom Agenten verarbeitet.</p>
      </div>
    `;
  } else {
    body = `
      <div class="card">
        <h2>❓ ${escape(q.question)}</h2>
        <p class="muted">Gestellt am ${created}</p>
        ${q.subject ? `<p><strong>Betreff:</strong> ${escape(q.subject)}</p>` : ''}
        ${q.from_addr ? `<p><strong>Von:</strong> ${escape(q.from_addr)}</p>` : ''}
        <hr>
        <form method="POST" action="/answer/${q.question_id}">
          <label for="answer">Deine Antwort (Freitext):</label>
          <textarea id="answer" name="answer" rows="6" autofocus
                    placeholder="z.B. AI.Aufbewahren.Kaeufe&#10;oder: ja, kenne ich&#10;oder: das ist Spam"
                    required></textarea>
          <button type="submit">Antwort senden</button>
        </form>
        ${error ? `<div class="card err" style="margin-top:14px">${escape(error)}</div>` : ''}
      </div>
    `;
  }

  return `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Mail-API Frage</title>
<style>
  :root { --bg:#0f1115; --fg:#e6e9ef; --muted:#8b94a3; --acc:#7c9cff; --code:#1a1f29; --ok:#4ade80; --warn:#fbbf24; --err:#f87171; }
  * { box-sizing: border-box; }
  body { background: var(--bg); color: var(--fg); font: 15px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; margin: 0; padding: 20px; }
  main { max-width: 600px; margin: 40px auto; }
  h1 { font-size: 1.3rem; margin: 0 0 16px; color: var(--acc); }
  .card { background: #161b25; border: 1px solid #232834; border-radius: 8px; padding: 18px 22px; margin-bottom: 14px; }
  .card.ok { border-color: #1a3a26; }
  .card.err { border-color: #4a1a1a; }
  h2 { font-size: 1.1rem; margin: 0 0 12px; }
  hr { border: 0; border-top: 1px solid #232834; margin: 14px 0; }
  label { display: block; margin-bottom: 6px; color: var(--muted); font-size: 0.9em; }
  textarea, input[type=text] { width: 100%; background: var(--code); color: var(--fg); border: 1px solid #232834; padding: 10px 12px; border-radius: 6px; font: inherit; resize: vertical; }
  button { background: var(--acc); color: #0a0c10; border: none; padding: 10px 18px; border-radius: 6px; font-weight: 600; cursor: pointer; font-size: 0.95em; margin-top: 10px; }
  pre { background: var(--code); padding: 10px 12px; border-radius: 6px; overflow-x: auto; white-space: pre-wrap; word-wrap: break-word; }
  .muted { color: var(--muted); font-size: 0.85em; }
</style>
</head>
<body>
<main>
<h1>📬 Mail-API Frage</h1>
${body}
</main>
</body>
</html>`;
}

export default async function (app: FastifyInstance) {

  // POST /ask
  app.post('/ask', async (req, reply) => {
    const parsed = AskSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid_body', details: parsed.error.flatten() });
    }
    const { question } = parsed.data;

    const lock = getCurrentLock();
    if (!lock) {
      return reply.code(409).send({ error: 'no_active_lock' });
    }

    if (!isPushoverConfigured()) {
      return reply.code(500).send({ error: 'pushover_not_configured' });
    }

    // Create question in DB
    const pq = createQuestion({
      uid: lock.uid,
      uidvalidity: lock.uidvalidity,
      folder: lock.folder,
      subject: lock.subject,
      from_addr: lock.from_addr,
      question,
    });

    // Block the mail (same as skip, but with a different reason)
    blockMail({
      uid: lock.uid,
      uidvalidity: lock.uidvalidity,
      folder: lock.folder,
      subject: lock.subject,
      from_addr: lock.from_addr,
      reason: `Question pending: ${question.slice(0, 100)}`,
      category: 'needs_human',
      confidence: null,
    });

    // Set IMAP flag
    try {
      await flagBlocked(lock.folder, lock.uid);
    } catch (e: any) {
      req.log.warn({ err: e.message }, 'failed to set IMAP flag');
    }

    // Send Pushover push
    const answerUrl = `https://mail-api.schaefer.zone/answer/${pq.question_id}`;
    const pushBody = `${answerUrl}\n\n${question}\n\nBetreff: ${lock.subject || '(kein Betreff)'}\nVon: ${lock.from_addr || '(unbekannt)'}`;
    try {
      const result = await sendPush({
        message: pushBody,
        title: '❓ Mail-API Frage',
        url: answerUrl,
        url_title: 'Antwort öffnen',
        priority: 0,
        sound: 'pushover',
      });
      if (result.status !== 200) {
        req.log.error({ status: result.status, body: result.body }, 'Pushover API error');
      }
    } catch (e: any) {
      req.log.error({ err: e.message }, 'Pushover send failed');
      // Don't fail the /ask request – the question is still in the DB and
      // can be answered via the /pending-questions endpoint.
    }

    // Clear the lock
    clearLock();
    audit({
      action: 'skip',
      uid: lock.uid,
      folder: lock.folder,
      reason: `Question asked: ${question.slice(0, 100)}`,
      client_ip: req.ip,
    });

    return reply.send({
      status: 'question_asked',
      question_id: pq.question_id,
      answer_url: answerUrl,
      uid: lock.uid,
    });
  });

  // GET /pending-questions (for agent to check)
  app.get('/pending-questions', async () => {
    const list = listPendingQuestions();
    return { questions: list, count: list.length };
  });

  // GET /answer/:id  (anonymous HTML page)
  app.get<{ Params: { id: string } }>('/answer/:id', async (req, reply) => {
    const q = getQuestionById(req.params.id);
    if (!q) {
      return reply.code(404).type('text/html').send(renderAnswerPage(
        { question: 'Nicht gefunden', status: 'expired', created_at: 0 }, 'Frage nicht gefunden (ungültiger oder gelöschter Link).'
      ));
    }
    return reply.type('text/html').send(renderAnswerPage(q));
  });

  // POST /answer/:id  (submit answer)
  app.post<{ Params: { id: string } }>('/answer/:id', async (req, reply) => {
    const parsed = AnswerSchema.safeParse(req.body);
    if (!parsed.success) {
      const q = getQuestionById(req.params.id);
      return reply.code(400).type('text/html').send(renderAnswerPage(q || {}, 'Antwort fehlt oder ist zu lang.'));
    }
    const q = getQuestionById(req.params.id);
    if (!q) {
      return reply.code(404).type('text/html').send(renderAnswerPage(
        { question: 'Nicht gefunden', status: 'expired', created_at: 0 }, 'Frage nicht gefunden.'
      ));
    }
    if (q.status !== 'pending') {
      return reply.type('text/html').send(renderAnswerPage(q));
    }
    const updated = answerQuestion(req.params.id, parsed.data.answer);
    audit({
      action: 'admin_action',
      uid: q.uid,
      reason: `Question answered: "${q.question.slice(0, 60)}..." → "${parsed.data.answer.slice(0, 60)}"`,
      client_ip: req.ip,
    });
    return reply.type('text/html').send(renderAnswerPage(updated, undefined, true));
  });

}
