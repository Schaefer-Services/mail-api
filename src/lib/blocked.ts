/**
 * Blocked mail registry. Mails skipped by the agent stay blocked until admin release.
 */
import db from '../db/index.js';

export interface BlockedMail {
  uid: number;
  uidvalidity: number;
  folder: string;
  subject: string | null;
  from_addr: string | null;
  reason: string;
  category: string;
  confidence: number | null;
  blocked_at: number;
  released_at: number | null;
  released_by: string | null;
  resolution: string | null;
}

export interface BlockInput {
  uid: number;
  uidvalidity: number;
  folder: string;
  subject: string | null;
  from_addr: string | null;
  reason: string;
  category: string;
  confidence: number | null;
}

export function blockMail(input: BlockInput): void {
  const now = Math.floor(Date.now() / 1000);
  db.prepare(`
    INSERT INTO blocked_mails
      (uid, uidvalidity, folder, subject, from_addr, reason, category, confidence, blocked_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(uidvalidity, uid) DO UPDATE SET
      reason = excluded.reason,
      category = excluded.category,
      confidence = excluded.confidence,
      blocked_at = excluded.blocked_at,
      released_at = NULL,
      released_by = NULL,
      resolution = NULL
  `).run(
    input.uid, input.uidvalidity, input.folder, input.subject, input.from_addr,
    input.reason, input.category, input.confidence, now
  );
}

/** Return set of currently-blocked UIDs (for IMAP filtering). */
export function getBlockedUidSet(): Set<number> {
  const rows = db.prepare(
    'SELECT uid FROM blocked_mails WHERE released_at IS NULL'
  ).all() as { uid: number }[];
  return new Set(rows.map(r => r.uid));
}

export function listBlocked(limit = 100): BlockedMail[] {
  return db.prepare(
    'SELECT * FROM blocked_mails WHERE released_at IS NULL ORDER BY blocked_at DESC LIMIT ?'
  ).all(limit) as BlockedMail[];
}

export function releaseBlocked(uidvalidity: number, uid: number, by: string = 'admin'): void {
  const now = Math.floor(Date.now() / 1000);
  db.prepare(`
    UPDATE blocked_mails
    SET released_at = ?, released_by = ?, resolution = 'released'
    WHERE uidvalidity = ? AND uid = ? AND released_at IS NULL
  `).run(now, by, uidvalidity, uid);
}

export function resolveBlocked(uidvalidity: number, uid: number, resolution: 'archived' | 'deleted'): void {
  const now = Math.floor(Date.now() / 1000);
  db.prepare(`
    UPDATE blocked_mails
    SET released_at = ?, released_by = 'admin', resolution = ?
    WHERE uidvalidity = ? AND uid = ? AND released_at IS NULL
  `).run(now, resolution, uidvalidity, uid);
}

export function getBlockedByUid(uidvalidity: number, uid: number): BlockedMail | null {
  return (db.prepare(
    'SELECT * FROM blocked_mails WHERE uidvalidity = ? AND uid = ?'
  ).get(uidvalidity, uid) as BlockedMail) || null;
}
