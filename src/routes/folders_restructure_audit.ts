/**
 * GET /folders  +  POST /folders  +  POST /restructure-request  +  GET /audit
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { listAiSubfolders, createSubfolder, countDirectAiSubfolders } from '../lib/imap.js';
import { getSettings } from '../lib/settings.js';
import { audit, listAudit } from '../lib/audit.js';
import db from '../db/index.js';

const CreateFolderSchema = z.object({
  name: z.string().regex(/^AI\./, "Name muss mit 'AI.' beginnen").max(200),
});

const RestructureSchema = z.object({
  action: z.enum(['rename', 'merge', 'delete']),
  from: z.string().min(1).max(200).optional(),
  to: z.string().min(1).max(200).optional(),
  reason: z.string().min(3).max(2000),
}).refine(d => {
  if (d.action !== 'delete' && !d.to) return false;
  if (d.action !== 'rename' && d.action !== 'merge' && d.action !== 'delete') return false;
  if (!d.from && d.action !== 'delete') return false;
  return true;
}, { message: 'from und to sind Pflicht bei rename/merge' });

export default async function (app: FastifyInstance) {

  // GET /folders
  app.get('/folders', async () => {
    const folders = await listAiSubfolders();
    return { folders, count: folders.length };
  });

  // POST /folders
  app.post('/folders', async (req, reply) => {
    const parsed = CreateFolderSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid_body', details: parsed.error.flatten() });
    }
    const { name } = parsed.data;
    const s = getSettings();
    const currentCount = await countDirectAiSubfolders();
    if (currentCount >= s.MAX_SUBFOLDERS) {
      return reply.code(400).send({
        error: 'max_subfolders_reached',
        current: currentCount,
        max: s.MAX_SUBFOLDERS,
      });
    }
    try {
      await createSubfolder(name);
    } catch (e: any) {
      return reply.code(400).send({ error: 'create_failed', message: e.message });
    }
    audit({ action: 'folder_create', target_folder: name, client_ip: req.ip });
    return reply.send({ status: 'created', path: name });
  });

  // POST /restructure-request
  app.post('/restructure-request', async (req, reply) => {
    const parsed = RestructureSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid_body', details: parsed.error.flatten() });
    }
    const { action, from, to, reason } = parsed.data;
    const now = Math.floor(Date.now() / 1000);
    const result = db.prepare(`
      INSERT INTO restructure_requests (action, from_folder, to_folder, reason, status, created_at)
      VALUES (?, ?, ?, ?, 'pending', ?)
    `).run(action, from ?? null, to ?? null, reason, now);
    audit({
      action: 'restructure_request',
      folder: from ?? undefined,
      target_folder: to ?? undefined,
      reason: `${action}: ${reason}`,
      client_ip: req.ip,
    });
    return reply.send({ status: 'request_submitted', id: result.lastInsertRowid });
  });

  // GET /audit
  app.get('/audit', async (req, reply) => {
    const limit = Math.min(parseInt((req.query as any).limit as string, 10) || 200, 1000);
    const since = (req.query as any).since ? parseInt((req.query as any).since as string, 10) : undefined;
    const entries = listAudit(limit, since);
    return reply.send({ entries, count: entries.length });
  });

}
