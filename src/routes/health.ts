/**
 * GET /health
 * No auth. Returns basic liveness.
 */
import type { FastifyInstance } from 'fastify';

export default async function (app: FastifyInstance) {
  app.get('/health', async () => {
    return { status: 'ok', ts: Math.floor(Date.now() / 1000) };
  });
}
