/**
 * Auth helpers: Bearer token for API, session cookie for admin UI.
 */
import type { FastifyRequest, FastifyReply } from 'fastify';

export function getApiToken(): string {
  const t = process.env.API_TOKEN;
  if (!t) throw new Error('API_TOKEN env var must be set');
  return t;
}

export function getAdminPassword(): string {
  return process.env.ADMIN_PASSWORD || '';
}

export async function requireApiToken(req: FastifyRequest, reply: FastifyReply): Promise<boolean> {
  const auth = req.headers.authorization || '';
  const m = auth.match(/^Bearer\s+(.+)$/i);
  if (!m || m[1] !== getApiToken()) {
    reply.code(401).send({ error: 'unauthorized', message: 'Missing or invalid Bearer token' });
    return false;
  }
  return true;
}

export async function requireAdminSession(req: FastifyRequest, reply: FastifyReply): Promise<boolean> {
  const sess = (req as any).session;
  if (!sess || sess.role !== 'admin') {
    reply.code(401).send({ error: 'admin_login_required' });
    return false;
  }
  return true;
}

/** Constant-time string comparison. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
