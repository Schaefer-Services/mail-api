/**
 * Lock manager. Single-row SQLite table ensures only one mail is locked at a time.
 */
import db from '../db/index.js';
import { getSettings } from './settings.js';

export interface CurrentLock {
  uid: number;
  uidvalidity: number;
  folder: string;
  subject: string | null;
  from_addr: string | null;
  locked_at: number;
  expires_at: number;
}

export function getCurrentLock(): CurrentLock | null {
  const row = db.prepare('SELECT * FROM current_lock WHERE id = 1').get() as any;
  return row ?? null;
}

export function setLock(lock: Omit<CurrentLock, 'locked_at' | 'expires_at'>): CurrentLock {
  const s = getSettings();
  const now = Math.floor(Date.now() / 1000);
  const expires = now + s.LOCK_TIMEOUT_MIN * 60;
  db.prepare(`
    INSERT INTO current_lock (id, uid, uidvalidity, folder, subject, from_addr, locked_at, expires_at)
    VALUES (1, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      uid = excluded.uid,
      uidvalidity = excluded.uidvalidity,
      folder = excluded.folder,
      subject = excluded.subject,
      from_addr = excluded.from_addr,
      locked_at = excluded.locked_at,
      expires_at = excluded.expires_at
  `).run(lock.uid, lock.uidvalidity, lock.folder, lock.subject, lock.from_addr, now, expires);
  return getCurrentLock()!;
}

export function clearLock(): void {
  db.prepare('DELETE FROM current_lock WHERE id = 1').run();
}

/** Auto-release expired locks. Called periodically by background job. */
export function autoReleaseExpiredLocks(): CurrentLock | null {
  const now = Math.floor(Date.now() / 1000);
  const expired = db.prepare('SELECT * FROM current_lock WHERE id = 1 AND expires_at < ?').get(now) as any;
  if (expired) {
    db.prepare('DELETE FROM current_lock WHERE id = 1').run();
    return expired;
  }
  return null;
}
