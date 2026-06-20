/**
 * IMAP connection pool (imapflow).
 * Maintains a single long-lived connection (more than enough for our use case).
 * Reconnects automatically on failure.
 */
import { ImapFlow, MailboxLockObject } from 'imapflow';
import { simpleParser } from 'mailparser';
import { convert as convertHtmlToText } from 'html-to-text';

export interface ImapConfig {
  host: string;
  port: number;
  user: string;
  pass: string;
}

let client: ImapFlow | null = null;
let connecting: Promise<ImapFlow> | null = null;

export function getImapConfig(): ImapConfig {
  const host = process.env.IMAP_HOST;
  const user = process.env.IMAP_USER;
  const pass = process.env.IMAP_PASS;
  if (!host || !user || !pass) {
    throw new Error('IMAP_HOST, IMAP_USER and IMAP_PASS must be set in .env');
  }
  return {
    host,
    port: parseInt(process.env.IMAP_PORT || '993', 10),
    user,
    pass,
  };
}

export async function getClient(): Promise<ImapFlow> {
  if (client && client.usable) return client;
  if (connecting) return connecting;

  const cfg = getImapConfig();
  connecting = (async () => {
    const c = new ImapFlow({
      host: cfg.host,
      port: cfg.port,
      auth: { user: cfg.user, pass: cfg.pass },
      logger: false,
      socketTimeout: 30000,
    });
    await c.connect();
    client = c;
    connecting = null;
    return c;
  })();

  try {
    return await connecting;
  } finally {
    connecting = null;
  }
}

export async function withMailbox<T>(
  folder: string,
  fn: (lock: MailboxLockObject, c: ImapFlow) => Promise<T>,
): Promise<T> {
  const c = await getClient();
  const lock = await c.getMailboxLock(folder);
  try {
    return await fn(lock, c);
  } finally {
    lock.release();
  }
}

/** Find the next eligible mail UID in `folder`, older than `olderThanSec` seconds, not flagged, not blocked. */
export async function findNextUid(
  folder: string,
  olderThanSec: number,
  blockedUids: Set<number>,
): Promise<{ uid: number; uidvalidity: number } | null> {
  return await withMailbox(folder, async (_lock, c) => {
    const status = await c.status(folder, { uidValidity: true });
    const uidvalidity = Number(status.uidValidity) || 0;

    // Search: not flagged, not deleted, older than X seconds
    const olderThanDate = new Date(Date.now() - olderThanSec * 1000);
    const searchResults = await c.search({
      seen: false,  // we want unseen
      // Use raw search for OLDER (RFC 5032)
    }, { uid: true });

    // imapflow doesn't natively support OLDER, so we use raw SEARCH
    // Fall back: fetch all UIDs (without flag Flagged) and filter by INTERNALDATE
    const uids = await c.search({ flagged: false }, { uid: true }) as number[];
    if (!uids || uids.length === 0) return null;

    // Sort descending (newest first), filter by age and blocked
    uids.sort((a, b) => b - a);

    // We need INTERNALDATE per UID. Fetch envelope for all candidates (cheap).
    // Take the highest UID first, check date, iterate.
    for (const uid of uids) {
      if (blockedUids.has(uid)) continue;
      const msg = await c.fetchOne(uid, { internalDate: true, envelope: true, flags: true }, { uid: true });
      if (!msg) continue;
      if (msg.flags?.has('\\Flagged')) continue;
      if (msg.flags?.has('\\Deleted')) continue;
      const internalDate = msg.internalDate ? new Date(msg.internalDate) : null;
      if (!internalDate) continue;
      const ageSec = (Date.now() - internalDate.getTime()) / 1000;
      if (ageSec < olderThanSec) continue;
      return { uid, uidvalidity };
    }
    return null;
  });
}

/** Fetch a full message (headers + body) as structured JSON. */
export async function fetchMessage(
  folder: string,
  uid: number,
): Promise<{
  uid: number;
  uidvalidity: number;
  folder: string;
  from: { name: string | null; addr: string };
  to: Array<{ name: string | null; addr: string }>;
  cc: Array<{ name: string | null; addr: string }>;
  subject: string;
  date: string | null;
  message_id: string | null;
  in_reply_to: string | null;
  headers: Record<string, string>;
  body: { text: string; html: string | null };
  attachments: Array<{ filename: string; mime: string; size: number; content_id: string | null }>;
  has_attachment: boolean;
  flags: string[];
}> {
  return await withMailbox(folder, async (_lock, c) => {
    const status = await c.status(folder, { uidValidity: true });
    const uidvalidity = Number(status.uidValidity) || 0;

    const msg = await c.fetchOne(uid, { source: true, flags: true, internalDate: true, envelope: true }, { uid: true });
    if (!msg) throw new Error(`Message UID ${uid} not found in folder ${folder}`);

    const source = msg.source instanceof Buffer ? msg.source : Buffer.from(msg.source as any);
    const parsed = await simpleParser(source);

    const headers: Record<string, string> = {};
    for (const [k, v] of parsed.headers.entries()) {
      headers[k] = String(v);
    }

    // Body handling: HTML is primary, because senders put the full message
    // content (formatting, links, tables, order details) in the HTML part
    // while the text/plain part is often just a short fallback or a
    // placeholder like "TEXT_FORMAT_BODY".
    //
    // Strategy:
    //   1. If HTML exists, convert it to readable plain text → body.text
    //      (text_source = 'html_converted'). body.html keeps the raw HTML.
    //   2. If no HTML exists (pure text/plain mail), use the text part
    //      verbatim → body.text (text_source = 'original'). body.html = null.
    const rawText = parsed.text ?? '';
    const rawHtml = typeof parsed.html === 'string' ? parsed.html : null;

    let text: string;
    let textSource: 'html_converted' | 'original';
    if (rawHtml) {
      try {
        text = convertHtmlToText(rawHtml, {
          wordwrap: 100,
          selectors: [
            { selector: 'img', format: 'skip' },
            { selector: 'a', options: { hideLinkHrefIfSameAsText: true } },
            { selector: 'style', format: 'skip' },
            { selector: 'script', format: 'skip' },
            { selector: 'head', format: 'skip' },
          ],
          preserveNewlines: true,
          decodeEntities: true,
        }).trim();
        textSource = 'html_converted';
      } catch {
        // If conversion fails, fall back to the raw text/plain part if any
        text = rawText;
        textSource = 'original';
      }
    } else {
      text = rawText;
      textSource = 'original';
    }

    return {
      uid,
      uidvalidity,
      folder,
      from: { name: parsed.from?.value?.[0]?.name ?? null, addr: parsed.from?.value?.[0]?.address ?? '' },
      to: (parsed.to ? (Array.isArray(parsed.to) ? parsed.to : [parsed.to]) : []).flatMap(a => a.value || []).map(v => ({ name: v.name ?? null, addr: v.address ?? '' })),
      cc: (parsed.cc ? (Array.isArray(parsed.cc) ? parsed.cc : [parsed.cc]) : []).flatMap(a => a.value || []).map(v => ({ name: v.name ?? null, addr: v.address ?? '' })),
      subject: parsed.subject ?? '',
      date: parsed.date ? parsed.date.toISOString() : null,
      message_id: parsed.messageId ?? null,
      in_reply_to: parsed.inReplyTo ?? null,
      headers,
      body: {
        text,
        text_source: textSource,
        html: rawHtml,
      },
      attachments: (parsed.attachments || []).map(a => ({
        filename: a.filename ?? 'unnamed',
        mime: a.contentType ?? 'application/octet-stream',
        size: a.size,
        content_id: a.contentId ?? null,
      })),
      has_attachment: !!(parsed.attachments && parsed.attachments.length > 0),
      flags: msg.flags ? Array.from(msg.flags) : [],
    };
  });
}

/** Move a single UID to target folder. Returns true on success. */
export async function moveUid(folder: string, uid: number, target: string): Promise<boolean> {
  return await withMailbox(folder, async (_lock, c) => {
    await c.messageMove(uid, target, { uid: true });
    return true;
  });
}

/** Set \Flagged on a UID (for skip = block). */
export async function flagBlocked(folder: string, uid: number): Promise<void> {
  return await withMailbox(folder, async (_lock, c) => {
    await c.messageFlagsAdd(uid, ['\\Flagged'], { uid: true });
  });
}

/** List all subfolders under AI. */
export async function listAiSubfolders(): Promise<Array<{ name: string; path: string; special: string | null }>> {
  const c = await getClient();
  const mailboxes = await c.list();
  return (mailboxes || [])
    .filter(m => m.path.startsWith('AI.') && m.path !== 'AI.Spam' || m.path === 'AI.Spam')
    .map(m => ({ name: m.name, path: m.path, special: m.specialUse || null }));
}

/** Create a new subfolder under AI. */
export async function createSubfolder(path: string): Promise<void> {
  const c = await getClient();
  await c.mailboxCreate(path);
}

/** Count direct subfolders of AI (e.g. AI.X but not AI.X.Y for the max-30 check). */
export async function countDirectAiSubfolders(): Promise<number> {
  const c = await getClient();
  const mailboxes = await c.list();
  const direct = (mailboxes || []).filter(m => {
    // AI.<name> with no further dots
    return /^AI\.[^.]+$/.test(m.path);
  });
  return direct.length;
}

/** Stream an attachment by index (0-based) of the given UID. */
export async function fetchAttachment(
  folder: string,
  uid: number,
  index: number,
): Promise<{ filename: string; mime: string; size: number; data: Buffer } | null> {
  return await withMailbox(folder, async (_lock, c) => {
    const msg = await c.fetchOne(uid, { source: true }, { uid: true });
    if (!msg) return null;
    const source = msg.source instanceof Buffer ? msg.source : Buffer.from(msg.source as any);
    const parsed = await simpleParser(source);
    const att = parsed.attachments?.[index];
    if (!att) return null;
    return {
      filename: att.filename ?? 'unnamed',
      mime: att.contentType ?? 'application/octet-stream',
      size: att.size,
      data: att.content instanceof Buffer ? att.content : Buffer.from(att.content as any),
    };
  });
}

/** Execute an approved restructure request (rename/merge/delete). */
export async function performRestructure(
  action: 'rename' | 'merge' | 'delete',
  from: string | null,
  to: string | null,
): Promise<void> {
  const c = await getClient();
  if (action === 'rename') {
    if (!from || !to) throw new Error('rename requires from and to');
    await c.mailboxRename(from, to);
  } else if (action === 'delete') {
    if (!from) throw new Error('delete requires from');
    await c.mailboxDelete(from);
  } else if (action === 'merge') {
    if (!from || !to) throw new Error('merge requires from and to');
    // Copy all messages from -> to, then delete from.
    const lock = await c.getMailboxLock(from);
    try {
      await c.messageCopy('*', to, { uid: true });
    } finally {
      lock.release();
    }
    await c.mailboxDelete(from);
  }
}
