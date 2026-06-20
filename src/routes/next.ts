/**
 * GET /next  +  GET /current  +  GET /current/attachments/:index
 */
import type { FastifyInstance } from 'fastify';
import { findNextUid, fetchMessage, fetchAttachment } from '../lib/imap.js';
import { getCurrentLock, setLock, clearLock } from '../lib/lock.js';
import { getBlockedUidSet } from '../lib/blocked.js';
import { getSettings } from '../lib/settings.js';
import { audit } from '../lib/audit.js';

export default async function (app: FastifyInstance) {

  // GET /next
  app.get('/next', async (req, reply) => {
    // If a lock already exists -> return the SAME locked mail again (200 OK).
    // This way, a client that crashed / lost state can just call /next again
    // without waiting for the lock to expire. The mail only advances when
    // /move or /skip is called.
    const existing = getCurrentLock();
    if (existing) {
      // If lock is expired, drop it and fall through to fetch next mail
      const now = Math.floor(Date.now() / 1000);
      if (existing.expires_at < now) {
        clearLock();
        audit({ action: 'lock_auto_release', uid: existing.uid, folder: existing.folder, reason: 'expired' });
      } else {
        // Re-fetch the currently locked mail and return it (200 OK, NOT 409)
        try {
          const msg = await fetchMessage(existing.folder, existing.uid);
          audit({ action: 'read', uid: msg.uid, folder: msg.folder, client_ip: req.ip, reason: 're-issued /next with active lock' });
          return reply.send({
            ...msg,
            locked_at: existing.locked_at,
            expires_at: existing.expires_at,
            lock_reissued: true,
          });
        } catch (e: any) {
          // Mail may have been moved externally; clear lock and fetch next
          clearLock();
          audit({ action: 'lock_auto_release', uid: existing.uid, folder: existing.folder, reason: 'fetch_failed: ' + e.message });
        }
      }
    }

    // Find next eligible mail
    const s = getSettings();
    const blockedUids = getBlockedUidSet();
    const next = await findNextUid('INBOX', s.MIN_AGE_HOURS * 3600, blockedUids);
    if (!next) {
      return reply.code(404).send({ error: 'no_eligible_mail', message: 'Keine berechtigte Mail gefunden.' });
    }

    // Fetch full message
    const msg = await fetchMessage('INBOX', next.uid);
    // Lock it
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
    // Check expiry
    const now = Math.floor(Date.now() / 1000);
    if (lock.expires_at < now) {
      clearLock();
      audit({ action: 'lock_auto_release', uid: lock.uid, folder: lock.folder, reason: 'expired' });
      return reply.code(404).send({ error: 'no_active_lock', message: 'Lock war abgelaufen und wurde freigegeben.' });
    }
    try {
      const msg = await fetchMessage(lock.folder, lock.uid);
      return reply.send({ ...msg, locked_at: lock.locked_at, expires_at: lock.expires_at });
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
