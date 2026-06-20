/**
 * GET /next  +  GET /current  +  GET /current/attachments/:index
 *
 * When a mail has been previously blocked because the agent asked a question
 * (POST /ask) and the user has answered, the mail is released and delivered
 * again via /next with the `user_answer` field set. The agent should then
 * apply the answer (e.g. move to the folder the user named).
 */
import type { FastifyInstance } from 'fastify';
import { findNextUid, fetchMessage, fetchAttachment } from '../lib/imap.js';
import { getCurrentLock, setLock, clearLock } from '../lib/lock.js';
import { getBlockedUidSet, releaseBlocked } from '../lib/blocked.js';
import { getSettings } from '../lib/settings.js';
import { audit } from '../lib/audit.js';
import { getAnsweredForUid, consumeAnswer } from '../lib/questions.js';

/**
 * Try to fetch a mail that has a pending answered question. These mails
 * are technically still blocked (so they won't be found by findNextUid),
 * but the agent is waiting for them with the answer attached.
 *
 * Returns { uid, uidvalidity } or null.
 */
async function findMailWithAnsweredQuestion():
  Promise<{ uid: number; uidvalidity: number } | null> {
  // Query DB for answered questions
  // (we import lazily to avoid circular deps)
  const db = (await import('../db/index.js')).default;
  const rows = db.prepare(`
    SELECT uid, uidvalidity FROM pending_questions
    WHERE status = 'answered'
    ORDER BY answered_at ASC
    LIMIT 1
  `).all() as { uid: number; uidvalidity: number }[];
  if (rows.length === 0) return null;
  return { uid: rows[0].uid, uidvalidity: rows[0].uidvalidity };
}

export default async function (app: FastifyInstance) {

  // GET /next
  app.get('/next', async (req, reply) => {
    // If a lock already exists -> return the SAME locked mail again (200 OK).
    const existing = getCurrentLock();
    if (existing) {
      const now = Math.floor(Date.now() / 1000);
      if (existing.expires_at < now) {
        clearLock();
        audit({ action: 'lock_auto_release', uid: existing.uid, folder: existing.folder, reason: 'expired' });
      } else {
        try {
          const msg = await fetchMessage(existing.folder, existing.uid);
          audit({ action: 'read', uid: msg.uid, folder: msg.folder, client_ip: req.ip, reason: 're-issued /next with active lock' });
          // Attach user_answer if exists
          const answered = getAnsweredForUid(msg.uidvalidity, msg.uid);
          const response: any = {
            ...msg,
            locked_at: existing.locked_at,
            expires_at: existing.expires_at,
            lock_reissued: true,
          };
          if (answered) {
            response.user_answer = {
              question: answered.question,
              answer: answered.answer,
              answered_at: answered.answered_at,
            };
          }
          return reply.send(response);
        } catch (e: any) {
          clearLock();
          audit({ action: 'lock_auto_release', uid: existing.uid, folder: existing.folder, reason: 'fetch_failed: ' + e.message });
        }
      }
    }

    // Priority 1: Check if any mail has a pending answered question
    const answeredMail = await findMailWithAnsweredQuestion();
    if (answeredMail) {
      try {
        const msg = await fetchMessage('INBOX', answeredMail.uid);
        // Release the block so /skip semantics are clean
        releaseBlocked(msg.uidvalidity, msg.uid, 'question_answered');
        // Get the answered question
        const answered = getAnsweredForUid(msg.uidvalidity, msg.uid);
        // Lock it
        const lock = setLock({
          uid: msg.uid,
          uidvalidity: msg.uidvalidity,
          folder: 'INBOX',
          subject: msg.subject,
          from_addr: msg.from.addr,
        });
        // Mark the question as consumed (so it won't be returned again)
        consumeAnswer(msg.uidvalidity, msg.uid);
        audit({ action: 'read', uid: msg.uid, folder: msg.folder, client_ip: req.ip, reason: 'delivered with user_answer' });
        const response: any = {
          ...msg,
          locked_at: lock.locked_at,
          expires_at: lock.expires_at,
          lock_reissued: false,
        };
        if (answered) {
          response.user_answer = {
            question: answered.question,
            answer: answered.answer,
            answered_at: answered.answered_at,
          };
        }
        return reply.send(response);
      } catch (e: any) {
        // Mail may have been moved externally; consume the answer anyway
        consumeAnswer(answeredMail.uidvalidity, answeredMail.uid);
        app.log.warn({ err: e.message, uid: answeredMail.uid }, 'could not fetch mail with answered question, skipping');
      }
    }

    // Priority 2: Find next eligible mail (normal flow)
    const s = getSettings();
    const blockedUids = getBlockedUidSet();
    const next = await findNextUid('INBOX', s.MIN_AGE_HOURS * 3600, blockedUids);
    if (!next) {
      return reply.code(404).send({ error: 'no_eligible_mail', message: 'Keine berechtigte Mail gefunden.' });
    }

    const msg = await fetchMessage('INBOX', next.uid);
    const lock = setLock({
      uid: msg.uid,
      uidvalidity: msg.uidvalidity,
      folder: 'INBOX',
      subject: msg.subject,
      from_addr: msg.from.addr,
    });
    audit({ action: 'read', uid: msg.uid, folder: msg.folder, client_ip: req.ip });
    return reply.send({ ...msg, locked_at: lock.locked_at, expires_at: lock.expires_at });
  });

  // GET /current
  app.get('/current', async (req, reply) => {
    const lock = getCurrentLock();
    if (!lock) return reply.code(404).send({ error: 'no_active_lock' });
    const now = Math.floor(Date.now() / 1000);
    if (lock.expires_at < now) {
      clearLock();
      audit({ action: 'lock_auto_release', uid: lock.uid, folder: lock.folder, reason: 'expired' });
      return reply.code(404).send({ error: 'no_active_lock', message: 'Lock war abgelaufen und wurde freigegeben.' });
    }
    try {
      const msg = await fetchMessage(lock.folder, lock.uid);
      const answered = getAnsweredForUid(msg.uidvalidity, msg.uid);
      const response: any = { ...msg, locked_at: lock.locked_at, expires_at: lock.expires_at };
      if (answered) {
        response.user_answer = {
          question: answered.question,
          answer: answered.answer,
          answered_at: answered.answered_at,
        };
      }
      return reply.send(response);
    } catch (e: any) {
      clearLock();
      audit({ action: 'lock_auto_release', uid: lock.uid, folder: lock.folder, reason: 'fetch_failed: ' + e.message });
      return reply.code(404).send({ error: 'no_active_lock', message: 'Mail nicht mehr erreichbar.' });
    }
  });

  // GET /current/attachments/:index
  app.get<{ Params: { index: string } }>('/current/attachments/:index', async (req, reply) => {
    const lock = getCurrentLock();
    if (!lock) return reply.code(404).send({ error: 'no_active_lock' });
    const idx = parseInt(req.params.index, 10);
    if (isNaN(idx) || idx < 0) return reply.code(400).send({ error: 'invalid_index' });
    const att = await fetchAttachment(lock.folder, lock.uid, idx);
    if (!att) return reply.code(404).send({ error: 'attachment_not_found' });
    reply.header('Content-Type', att.mime);
    reply.header('Content-Disposition', `attachment; filename="${att.filename.replace(/"/g, '\\"')}"`);
    reply.header('Content-Length', String(att.size));
    return reply.send(att.data);
  });

}
