/**
 * POST /move  (only move; skip is gone — use /ask instead)
 *
 * Historically there was a POST /skip that permanently blocked a mail.
 * It was removed because the agent should always either move a mail or
 * ask the user a question (POST /ask). There is no "skip without asking"
 * anymore.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getCurrentLock, clearLock } from '../lib/lock.js';
import { moveUid } from '../lib/imap.js';
import { audit } from '../lib/audit.js';

const MoveSchema = z.object({
  to: z.string().min(1).max(200),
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

  // POST /skip is intentionally NOT registered.
  // Use POST /ask instead if you're uncertain about a mail.

}
