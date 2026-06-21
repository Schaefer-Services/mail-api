/**
 * AI-Mail-API server.
 * Fastify + imapflow + better-sqlite3.
 *
 * Endpoints (all under /):
 *   GET  /                                 Self-describing landing page (no auth)
 *   GET  /health                           Liveness (no auth)
 *   GET  /next                             Get next eligible mail (Bearer)
 *   GET  /current                          Re-fetch currently locked mail (Bearer)
 *   GET  /current/attachments/:index       Stream attachment (Bearer)
 *   POST /move                             Move currently locked mail (Bearer)
 *   POST /skip                             Skip & block currently locked mail (Bearer)
 *   GET  /folders                          List AI.* folders (Bearer)
 *   POST /folders                          Create new AI.* subfolder (Bearer)
 *   POST /restructure-request              Submit rename/merge/delete request (Bearer)
 *   GET  /audit                            Audit log (Bearer)
 *
 *   GET  /learned                          List learned rules (Bearer)
 *   POST /learned                          Add/update learned rule (Bearer)
 *   DELETE /learned                        Delete learned rule (Bearer)
 *   GET  /learned/spam-link-hosts          List spam link-host blacklist (Bearer)
 *   POST /learned/spam-link-hosts          Add host to blacklist (Bearer)
 *   DELETE /learned/spam-link-hosts/:host  Remove host from blacklist (Bearer)
 *   GET  /learned/counter                  Get processing counter (Bearer)
 *   POST /learned/counter                  Set counter (Bearer)
 *   POST /learned/counter/increment        Increment counter field (Bearer)
 *
 *   /admin/*                               Admin UI (cookie session)
 */
import 'dotenv/config';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import formbody from '@fastify/formbody';
import fastifyStatic from '@fastify/static';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import rootRoute from './routes/root.js';
import healthRoute from './routes/health.js';
import helpRoute from './routes/help.js';
import nextRoute from './routes/next.js';
import moveSkipRoute from './routes/move_skip.js';
import foldersRoute from './routes/folders_restructure_audit.js';
import learnedRoute from './routes/learned.js';
import askRoute from './routes/ask.js';
import adminRoute from './admin/routes.js';

import { requireApiToken } from './lib/auth.js';
import { audit } from './lib/audit.js';
import { autoReleaseExpiredLocks } from './lib/lock.js';
import './db/index.js'; // init db on startup

const __dirname = dirname(fileURLToPath(import.meta.url));

const PORT = parseInt(process.env.PORT || '12700', 10);
const HOST = process.env.HOST || '127.0.0.1';

const app = Fastify({
  logger: {
    level: process.env.LOG_LEVEL || 'info',
    transport: process.env.NODE_ENV === 'development'
      ? { target: 'pino-pretty', options: { colorize: true } }
      : undefined,
  },
  trustProxy: true,
  bodyLimit: 1024 * 1024, // 1 MB JSON body limit
});

// Cookies (for admin session)
app.register(cookie, { secret: process.env.COOKIE_SECRET || 'change-me-in-prod' });

// Form body parser (for HTML forms: /answer/:token, /admin/login, etc.)
app.register(formbody);

// Static files (admin assets if any)
await app.register(fastifyStatic, {
  root: resolve(__dirname, '../public'),
  prefix: '/static/',
  decorateReply: false,
});

// Hook: Bearer token auth for all protected routes
// Note: /answer/:id is PUBLIC (no auth) because the link comes from a
// Pushover push and the user shouldn't have to log in.
const PROTECTED_PREFIXES = [
  '/next', '/current', '/move', '/folders',
  '/restructure-request', '/audit',
  '/learned',
  '/ask', '/pending-questions',
];
app.addHook('onRequest', async (req, reply) => {
  for (const p of PROTECTED_PREFIXES) {
    if (req.url === p || req.url.startsWith(p + '/') || req.url.startsWith(p + '?')) {
      const ok = await requireApiToken(req, reply);
      if (!ok) return;
      return; // auth ok
    }
  }
});

// Public routes (no auth)
await app.register(rootRoute);
await app.register(healthRoute);
await app.register(helpRoute);

// Protected API routes
await app.register(nextRoute);
await app.register(moveSkipRoute);
await app.register(foldersRoute);
await app.register(learnedRoute);
await app.register(askRoute);  // /ask and /pending-questions are protected; /answer/:id is public

// Admin UI
await app.register(adminRoute, { prefix: '/admin' });

// Background job: auto-release expired locks every 30s
setInterval(() => {
  try {
    const released = autoReleaseExpiredLocks();
    if (released) {
      audit({ action: 'lock_auto_release', uid: released.uid, folder: released.folder, reason: 'background_timer_expired' });
      app.log.info({ uid: released.uid }, 'auto-released expired lock');
    }
  } catch (e: any) {
    app.log.error({ err: e.message }, 'auto-release failed');
  }
}, 30_000);

// Start
app.listen({ host: HOST, port: PORT }).then(() => {
  app.log.info(`AI-Mail-API listening on ${HOST}:${PORT}`);
}).catch(err => {
  app.log.error({ err }, 'failed to start');
  process.exit(1);
});

// Graceful shutdown
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    app.log.info({ sig }, 'shutting down');
    await app.close();
    process.exit(0);
  });
}
