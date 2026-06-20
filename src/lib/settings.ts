/**
 * Settings store. Reads from SQLite table `settings`.
 * .env provides initial defaults; admin UI can update at runtime.
 */
import db from '../db/index.js';

export interface Settings {
  MIN_AGE_HOURS: number;
  MAX_SUBFOLDERS: number;
  LOCK_TIMEOUT_MIN: number;
}

export function getSettings(): Settings {
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
  const map = new Map(rows.map(r => [r.key, r.value]));
  return {
    MIN_AGE_HOURS: parseInt(map.get('MIN_AGE_HOURS') ?? process.env.MIN_AGE_HOURS ?? '10', 10),
    MAX_SUBFOLDERS: parseInt(map.get('MAX_SUBFOLDERS') ?? process.env.MAX_SUBFOLDERS ?? '30', 10),
    LOCK_TIMEOUT_MIN: parseInt(map.get('LOCK_TIMEOUT_MIN') ?? process.env.LOCK_TIMEOUT_MIN ?? '5', 10),
  };
}

export function updateSetting(key: keyof Settings, value: number): void {
  if (!['MIN_AGE_HOURS', 'MAX_SUBFOLDERS', 'LOCK_TIMEOUT_MIN'].includes(key)) {
    throw new Error(`Unknown setting: ${key}`);
  }
  db.prepare(`
    INSERT INTO settings (key, value, updated_at) VALUES (?, ?, strftime('%s','now'))
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(key, String(value));
}
