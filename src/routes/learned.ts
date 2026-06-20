/**
 * GET /learned                         – alle Regeln auflisten
 * POST /learned                        – neue Regel hinzufügen oder aktualisieren
 * DELETE /learned                      – Regel löschen (Body: {sender_pattern, subject_pattern?})
 *
 * GET /learned/spam-link-hosts         – Link-Host-Blacklist abrufen
 * POST /learned/spam-link-hosts        – Host hinzufügen (Body: {host})
 * DELETE /learned/spam-link-hosts/:host – Host entfernen
 *
 * GET /learned/counter                 – Counter abrufen
 * POST /learned/counter                – Counter setzen (Body: {moved?, skipped?, uncertain?, total?})
 * POST /learned/counter/increment      – Counter-Feld inkrementieren (Body: {field, by?})
 *
 * All routes require Bearer token (already enforced by onRequest hook in server.ts).
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  listLearnedRules, addLearnedRule, deleteLearnedRule,
  listSpamLinkHosts, addSpamLinkHost, removeSpamLinkHost,
  getCounter, setCounter, incrementCounter,
  getKnowledge, setKnowledge, appendKnowledge,
} from '../lib/learned.js';
import { audit } from '../lib/audit.js';

const AddRuleSchema = z.object({
  sender_pattern: z.string().min(1).max(200),
  subject_pattern: z.string().max(200).optional().default(''),
  target: z.string().regex(/^AI\./, "target must start with 'AI.'"),
  reason: z.string().max(500).optional().default(''),
});

const DeleteRuleSchema = z.object({
  sender_pattern: z.string().min(1).max(200),
  subject_pattern: z.string().max(200).optional().default(''),
});

const AddHostSchema = z.object({
  host: z.string().min(1).max(200),
});

const SetCounterSchema = z.object({
  moved: z.number().int().min(0).optional(),
  skipped: z.number().int().min(0).optional(),
  uncertain: z.number().int().min(0).optional(),
  total: z.number().int().min(0).optional(),
});

const IncrementCounterSchema = z.object({
  field: z.enum(['moved', 'skipped', 'uncertain', 'total']),
  by: z.number().int().min(1).optional().default(1),
});

export default async function (app: FastifyInstance) {

  // === Learned rules ===

  app.get('/learned', async () => {
    const rules = listLearnedRules();
    return { rules, count: rules.length };
  });

  app.post('/learned', async (req, reply) => {
    const parsed = AddRuleSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid_body', details: parsed.error.flatten() });
    }
    const rule = addLearnedRule(parsed.data);
    audit({
      action: 'admin_action',
      reason: `learned_rule_added: ${rule.sender_pattern} → ${rule.target}`,
      client_ip: req.ip,
    });
    return reply.send({ status: 'added', rule });
  });

  app.delete('/learned', async (req, reply) => {
    const parsed = DeleteRuleSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid_body', details: parsed.error.flatten() });
    }
    const removed = deleteLearnedRule(parsed.data.sender_pattern, parsed.data.subject_pattern || '');
    audit({
      action: 'admin_action',
      reason: `learned_rule_removed: ${parsed.data.sender_pattern}`,
      client_ip: req.ip,
    });
    return reply.send({ status: removed ? 'removed' : 'not_found' });
  });

  // === Spam link hosts ===

  app.get('/learned/spam-link-hosts', async () => {
    return listSpamLinkHosts();
  });

  app.post('/learned/spam-link-hosts', async (req, reply) => {
    const parsed = AddHostSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid_body', details: parsed.error.flatten() });
    }
    const result = addSpamLinkHost(parsed.data.host);
    audit({
      action: 'admin_action',
      reason: `spam_link_host_added: ${parsed.data.host}`,
      client_ip: req.ip,
    });
    return reply.send({ status: 'added', ...result });
  });

  app.delete<{ Params: { host: string } }>('/learned/spam-link-hosts/:host', async (req, reply) => {
    const host = decodeURIComponent(req.params.host);
    const result = removeSpamLinkHost(host);
    audit({
      action: 'admin_action',
      reason: `spam_link_host_removed: ${host}`,
      client_ip: req.ip,
    });
    return reply.send({ status: 'removed', ...result });
  });

  // === Counter ===

  app.get('/learned/counter', async () => {
    return getCounter();
  });

  app.post('/learned/counter', async (req, reply) => {
    const parsed = SetCounterSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid_body', details: parsed.error.flatten() });
    }
    const counter = setCounter(parsed.data);
    audit({
      action: 'admin_action',
      reason: `counter_set: ${JSON.stringify(counter)}`,
      client_ip: req.ip,
    });
    return reply.send({ status: 'set', counter });
  });

  app.post('/learned/counter/increment', async (req, reply) => {
    const parsed = IncrementCounterSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid_body', details: parsed.error.flatten() });
    }
    const counter = incrementCounter(parsed.data.field, parsed.data.by);
    return reply.send({ status: 'incremented', counter });
  });

  // === Knowledge base (free-text) ===

  app.get('/learned/knowledge', async () => {
    const content = getKnowledge();
    return { content, length: content.length };
  });

  // Replace the entire knowledge file
  app.post('/learned/knowledge', async (req, reply) => {
    const body = req.body as any;
    if (typeof body?.content !== 'string') {
      return reply.code(400).send({ error: 'invalid_body', message: 'content (string) required' });
    }
    const content = setKnowledge(body.content);
    audit({
      action: 'admin_action',
      reason: `knowledge_set (${content.length} bytes)`,
      client_ip: req.ip,
    });
    return reply.send({ status: 'set', length: content.length });
  });

  // Append a section (replaces section if header exists)
  const AppendKnowledgeSchema = z.object({
    section: z.string().min(1).max(200),
    content: z.string().max(50_000),
  });

  app.post('/learned/knowledge/append', async (req, reply) => {
    const parsed = AppendKnowledgeSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid_body', details: parsed.error.flatten() });
    }
    const content = appendKnowledge(parsed.data.section, parsed.data.content);
    audit({
      action: 'admin_action',
      reason: `knowledge_section_added: ${parsed.data.section}`,
      client_ip: req.ip,
    });
    return reply.send({ status: 'appended', section: parsed.data.section, length: content.length });
  });

}
