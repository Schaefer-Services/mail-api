/**
 * Audit logger. Append-only JSONL records.
 */
import db from '../db/index.js';

export type AuditAction =
  | 'read' | 'move' | 'skip' | 'folder_create'
  | 'restructure_request' | 'lock_auto_release'
  | 'admin_login' | 'admin_action';

export interface AuditEntry {
  action: AuditAction;
  uid?: number;
  folder?: string;
  target_folder?: string;
  reason?: string;
  client_ip?: string;
}

export function audit(entry: AuditEntry): void {
  const now = Math.floor(Date.now() / 1000);
  db.prepare(`
    INSERT INTO audit_log (ts, action, uid, folder, target_folder, reason, client_ip)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    now, entry.action,
    entry.uid ?? null,
    entry.folder ?? null,
    entry.target_folder ?? null,
    entry.reason ?? null,
    entry.client_ip ?? null,
  );
}

export function listAudit(limit = 200, sinceSec?: number): Array<any> {
  if (sinceSec) {
    return db.prepare(
      'SELECT * FROM audit_log WHERE ts >= ? ORDER BY ts DESC LIMIT ?'
    ).all(sinceSec, limit) as any[];
  }
  return db.prepare(
    'SELECT * FROM audit_log ORDER BY ts DESC LIMIT ?'
  ).all(limit) as any[];
}
