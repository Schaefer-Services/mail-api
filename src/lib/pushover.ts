/**
 * Pushover notification client.
 * Sends push messages to Michael's devices via the Pushover API.
 *
 * API docs: https://pushover.net/api
 */
import { request } from 'node:https';
import { request as httpRequest } from 'node:http';

const PUSHOVER_API_TOKEN = process.env.PUSHOVER_API_TOKEN || '';
const PUSHOVER_USER_KEY = process.env.PUSHOVER_USER_KEY || '';

export interface PushMessage {
  message: string;
  title?: string;
  url?: string;
  url_title?: string;
  priority?: -2 | -1 | 0 | 1 | 2;  // -2 lowest, 2 emergency
  sound?: string;
  device?: string;
}

export function isPushoverConfigured(): boolean {
  return PUSHOVER_API_TOKEN.length > 0 && PUSHOVER_USER_KEY.length > 0;
}

export async function sendPush(msg: PushMessage): Promise<{ status: number; body: any }> {
  if (!isPushoverConfigured()) {
    throw new Error('Pushover not configured: PUSHOVER_API_TOKEN or PUSHOVER_USER_KEY missing');
  }

  const body = new URLSearchParams({
    token: PUSHOVER_API_TOKEN,
    user: PUSHOVER_USER_KEY,
    message: msg.message,
    ...(msg.title && { title: msg.title }),
    ...(msg.url && { url: msg.url }),
    ...(msg.url_title && { url_title: msg.url_title }),
    ...(msg.priority !== undefined && { priority: String(msg.priority) }),
    ...(msg.sound && { sound: msg.sound }),
    ...(msg.device && { device: msg.device }),
  }).toString();

  return new Promise((resolve, reject) => {
    const req = request({
      hostname: 'api.pushover.net',
      port: 443,
      path: '/1/messages.json',
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(body),
      },
      timeout: 15000,
    }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        let parsed: any;
        try { parsed = JSON.parse(data); } catch { parsed = data; }
        resolve({ status: res.statusCode || 0, body: parsed });
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.write(body);
    req.end();
  });
}
