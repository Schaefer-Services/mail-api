/**
 * POST /move  +  POST /skip
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getCurrentLock, clearLock } from '../lib/lock.js';
import { moveUid, flagBlocked } from '../lib/imap.js';
import { blockMail, getBlockedByUid } from '../lib/blocked.js';
import { audit } from '../lib/audit.js';

const MoveSchema = z.object({
  to: z.string().min(1).max(200),
});

const SkipSchema = z.object({
  reason: z.string().min(3).max(2000),
  category: z.enum(['uncertain_security', 'private_sensitive', 'needs_human', 'spam_suspect', 'other']),
  confidence: z.number().min(0).max(1).optional(),
});

export default async function (app: FastifyInstance) {

  // POST /move
  app.post('/move', async (req, reply) => {
    const parsed = MoveSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid_body', details: parsed.error.flatten() });
    }
    const { to } = parsed.data;

    // Whitelist: target must start with AI.
    if (!to.startsWith('AI.')) {
      return reply.code(400).send({ error: 'invalid_target', message: "Target muss mit 'AI.' beginnen." });
    }

    const lock = getCurrentLock();
    if (!lock) {
      return reply.code(409).send({ error: 'no_active_lock' });
    }

    // Perform the move
    try {
      await moveUid(lock.folder, lock.uid, to);
    } catch (e: any) {
      return reply.code(500).send({ error: 'move_failed', message: e.message });
    }

    clearLock();
    audit({
      action: 'move',
      uid: lock.uid,
      folder: lock.folder,
      target_folder: to,
      client_ip: req.ip,
    });

    return reply.send({ status: 'moved', uid: lock.uid, from: lock.folder, to });
  });

  // POST /skip
  app.post('/skip', async (req, reply) => {
    const parsed = SkipSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid_body', details: parsed.error.flatten() });
    }
    const { reason, category, confidence } = parsed.data;

    const lock = getCurrentLock();
    if (!lock) {
      return reply.code(409).send({ error: 'no_active_lock' });
    }

    // Block in DB
    blockMail({
      uid: lock.uid,
      uidvalidity: lock.uidvalidity,
      folder: lock.folder,
      subject: lock.subject,
      from_addr: lock.from_addr,
      reason,
      category,
      confidence: confidence ?? null,
    });

    // Set IMAP flag so it's also visible in mail client
    try {
      await flagBlocked(lock.folder, lock.uid);
    } catch (e: any) {
      // Not fatal; log it
      req.log.warn({ err: e.message }, 'failed to set IMAP flag');
    }

    clearLock();
    audit({
      action: 'skip',
      uid: lock.uid,
      folder: lock.folder,
      reason: `${category}: ${reason}`,
      client_ip: req.ip,
    });

    return reply.send({ status: 'skipped', uid: lock.uid, blocked_until: 'admin_release' });
  });

}
