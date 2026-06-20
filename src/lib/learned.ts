/**
 * Learned rules storage.
 *
 * Lerndaten liegen im VPS-Verzeichnis data/learned/:
 *   learned.jsonl          – Array von {sender_pattern, subject_pattern, target, reason, learned_at}
 *   spam_link_hosts.json   – { spam_link_hosts: string[], synced_at: string }
 *   counter.json           – { moved, skipped, uncertain, total }
 *
 * Alle Dateien werden über diese Modul-Funktionen gelesen/geschrieben.
 * Writes sind atomar (write to temp + rename) um Race-Conditions zu vermeiden.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, unlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.LEARNED_DATA_DIR || resolve(__dirname, '../../data/learned');

const LEARNED_FILE = join(DATA_DIR, 'learned.jsonl');
const SPAM_HOSTS_FILE = join(DATA_DIR, 'spam_link_hosts.json');
const COUNTER_FILE = join(DATA_DIR, 'counter.json');
const KNOWLEDGE_FILE = join(DATA_DIR, 'knowledge.md');

export interface LearnedRule {
  sender_pattern: string;
  subject_pattern: string;
  target: string;
  reason: string;
  learned_at: string;
}

export interface Counter {
  moved: number;
  skipped: number;
  uncertain: number;
  total: number;
}

export interface SpamLinkHosts {
  spam_link_hosts: string[];
  synced_at: string;
}

// Ensure dir exists
function ensureDir() {
  if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });
}

// === Learned rules ===

export function listLearnedRules(): LearnedRule[] {
  ensureDir();
  if (!existsSync(LEARNED_FILE)) return [];
  const content = readFileSync(LEARNED_FILE, 'utf-8');
  const rules: LearnedRule[] = [];
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      rules.push(JSON.parse(trimmed));
    } catch {
      // skip malformed line
    }
  }
  return rules;
}

export function findLearnedRule(senderPattern: string, subjectPattern: string = ''): LearnedRule | null {
  const rules = listLearnedRules();
  const sp = senderPattern.toLowerCase();
  const subj = subjectPattern.toLowerCase();
  return rules.find(r =>
    r.sender_pattern.toLowerCase() === sp &&
    r.subject_pattern.toLowerCase() === subj
  ) || null;
}

export function addLearnedRule(rule: Omit<LearnedRule, 'learned_at'>): LearnedRule {
  ensureDir();
  const fullRule: LearnedRule = {
    ...rule,
    learned_at: new Date().toISOString(),
  };

  // Read existing rules
  const existing = listLearnedRules();

  // Replace if same sender_pattern + subject_pattern exists, otherwise append
  const sp = rule.sender_pattern.toLowerCase();
  const subj = (rule.subject_pattern || '').toLowerCase();
  const filtered = existing.filter(r =>
    !(r.sender_pattern.toLowerCase() === sp &&
      r.subject_pattern.toLowerCase() === subj)
  );
  filtered.push(fullRule);

  // Atomic write: write to temp file, then rename
  const tmpFile = LEARNED_FILE + '.tmp';
  const content = filtered.map(r => JSON.stringify(r, null, 0)).join('\n') + '\n';
  writeFileSync(tmpFile, content, 'utf-8');
  renameSync(tmpFile, LEARNED_FILE);

  return fullRule;
}

export function deleteLearnedRule(senderPattern: string, subjectPattern: string = ''): boolean {
  if (!existsSync(LEARNED_FILE)) return false;
  const existing = listLearnedRules();
  const sp = senderPattern.toLowerCase();
  const subj = subjectPattern.toLowerCase();
  const filtered = existing.filter(r =>
    !(r.sender_pattern.toLowerCase() === sp &&
      r.subject_pattern.toLowerCase() === subj)
  );
  if (filtered.length === existing.length) return false; // nothing removed
  const tmpFile = LEARNED_FILE + '.tmp';
  const content = filtered.map(r => JSON.stringify(r, null, 0)).join('\n') + (filtered.length ? '\n' : '');
  writeFileSync(tmpFile, content, 'utf-8');
  renameSync(tmpFile, LEARNED_FILE);
  return true;
}

// === Spam link hosts ===

export function listSpamLinkHosts(): SpamLinkHosts {
  ensureDir();
  if (!existsSync(SPAM_HOSTS_FILE)) {
    return { spam_link_hosts: [], synced_at: new Date().toISOString() };
  }
  const content = readFileSync(SPAM_HOSTS_FILE, 'utf-8');
  try {
    return JSON.parse(content);
  } catch {
    return { spam_link_hosts: [], synced_at: new Date().toISOString() };
  }
}

export function addSpamLinkHost(host: string): SpamLinkHosts {
  const current = listSpamLinkHosts();
  const normalized = host.toLowerCase().trim();
  if (!normalized) return current;
  if (!current.spam_link_hosts.includes(normalized)) {
    current.spam_link_hosts.push(normalized);
  }
  current.synced_at = new Date().toISOString();
  ensureDir();
  const tmpFile = SPAM_HOSTS_FILE + '.tmp';
  writeFileSync(tmpFile, JSON.stringify(current, null, 2), 'utf-8');
  renameSync(tmpFile, SPAM_HOSTS_FILE);
  return current;
}

export function removeSpamLinkHost(host: string): SpamLinkHosts {
  const current = listSpamLinkHosts();
  const normalized = host.toLowerCase().trim();
  current.spam_link_hosts = current.spam_link_hosts.filter(h => h !== normalized);
  current.synced_at = new Date().toISOString();
  ensureDir();
  const tmpFile = SPAM_HOSTS_FILE + '.tmp';
  writeFileSync(tmpFile, JSON.stringify(current, null, 2), 'utf-8');
  renameSync(tmpFile, SPAM_HOSTS_FILE);
  return current;
}

// === Counter ===

export function getCounter(): Counter {
  ensureDir();
  if (!existsSync(COUNTER_FILE)) {
    return { moved: 0, skipped: 0, uncertain: 0, total: 0 };
  }
  try {
    const content = readFileSync(COUNTER_FILE, 'utf-8');
    return JSON.parse(content);
  } catch {
    return { moved: 0, skipped: 0, uncertain: 0, total: 0 };
  }
}

export function setCounter(counter: Partial<Counter>): Counter {
  const current = getCounter();
  const updated: Counter = {
    moved: typeof counter.moved === 'number' ? counter.moved : current.moved,
    skipped: typeof counter.skipped === 'number' ? counter.skipped : current.skipped,
    uncertain: typeof counter.uncertain === 'number' ? counter.uncertain : current.uncertain,
    total: typeof counter.total === 'number' ? counter.total : current.total,
  };
  ensureDir();
  const tmpFile = COUNTER_FILE + '.tmp';
  writeFileSync(tmpFile, JSON.stringify(updated, null, 2), 'utf-8');
  renameSync(tmpFile, COUNTER_FILE);
  return updated;
}

export function incrementCounter(field: keyof Counter, by: number = 1): Counter {
  const current = getCounter();
  current[field] = (current[field] as number) + by;
  ensureDir();
  const tmpFile = COUNTER_FILE + '.tmp';
  writeFileSync(tmpFile, JSON.stringify(current, null, 2), 'utf-8');
  renameSync(tmpFile, COUNTER_FILE);
  return current;
}

// === Knowledge base (free-text) ===
// Markdown file with structured sections. Loaded by the agent at startup
// to get contextual hints (e.g. "Michael is in Privatinsolvenz, Anwältin
// is Christine Wesche @ insbw.de").

export function getKnowledge(): string {
  ensureDir();
  if (!existsSync(KNOWLEDGE_FILE)) return '';
  return readFileSync(KNOWLEDGE_FILE, 'utf-8');
}

export function setKnowledge(content: string): string {
  ensureDir();
  const tmpFile = KNOWLEDGE_FILE + '.tmp';
  writeFileSync(tmpFile, content, 'utf-8');
  renameSync(tmpFile, KNOWLEDGE_FILE);
  return content;
}

export function appendKnowledge(section: string, content: string): string {
  const current = getKnowledge();
  // Append a new section. If the section already exists (by header), replace it.
  const header = `## ${section}`;
  const lines = current.split('\n');
  const out: string[] = [];
  let skipping = false;
  let found = false;
  for (const line of lines) {
    if (line.startsWith('## ')) {
      if (skipping) skipping = false;
      if (line === header) {
        skipping = true;
        found = true;
        // Insert new section here
        out.push(header);
        out.push('');
        out.push(content.trim());
        out.push('');
        continue;
      }
    }
    if (!skipping) out.push(line);
  }
  if (!found) {
    if (out.length && out[out.length - 1] !== '') out.push('');
    out.push(header);
    out.push('');
    out.push(content.trim());
    out.push('');
  }
  const result = out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  ensureDir();
  const tmpFile = KNOWLEDGE_FILE + '.tmp';
  writeFileSync(tmpFile, result, 'utf-8');
  renameSync(tmpFile, KNOWLEDGE_FILE);
  return result;
}
