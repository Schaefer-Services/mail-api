/**
 * Pending questions storage.
 *
 * When the agent is uncertain about a mail, it calls POST /ask with a
 * question. The mail is blocked (just like /skip), and a Pushover push
 * is sent to the user with a link to answer.
 *
 * After the user answers via the link, the mail is released from blocked
 * state, and the next /next call returns it again with user_answer set.
 */
import db from '../db/index.js';
import { randomUUID } from 'node:crypto';

export interface PendingQuestion {
  id: number;
  question_id: string;        // UUID token for answer URL
  uid: number;
  uidvalidity: number;
  folder: string;
  subject: string | null;
  from_addr: string | null;
  question: string;
  status: 'pending' | 'answered' | 'expired';
  answer: string | null;
  created_at: number;
  answered_at: number | null;
}

export interface CreateQuestionInput {
  uid: number;
  uidvalidity: number;
  folder: string;
  subject: string | null;
  from_addr: string | null;
  question: string;
}

export function createQuestion(input: CreateQuestionInput): PendingQuestion {
  const question_id = randomUUID();
  const now = Math.floor(Date.now() / 1000);
  const result = db.prepare(`
    INSERT INTO pending_questions
      (question_id, uid, uidvalidity, folder, subject, from_addr, question, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)
  `).run(
    question_id, input.uid, input.uidvalidity, input.folder,
    input.subject, input.from_addr, input.question, now
  );
  return getQuestionById(question_id)!;
}

export function getQuestionById(question_id: string): PendingQuestion | null {
  return (db.prepare(
    'SELECT * FROM pending_questions WHERE question_id = ?'
  ).get(question_id) as PendingQuestion) || null;
}

export function listPendingQuestions(): PendingQuestion[] {
  return db.prepare(
    "SELECT * FROM pending_questions WHERE status = 'pending' ORDER BY created_at DESC"
  ).all() as PendingQuestion[];
}

export function listAnsweredForUid(uidvalidity: number, uid: number): PendingQuestion[] {
  return db.prepare(
    "SELECT * FROM pending_questions WHERE uidvalidity = ? AND uid = ? AND status = 'answered' ORDER BY answered_at DESC"
  ).all(uidvalidity, uid) as PendingQuestion[];
}

export function answerQuestion(question_id: string, answer: string): PendingQuestion | null {
  const now = Math.floor(Date.now() / 1000);
  const result = db.prepare(`
    UPDATE pending_questions
    SET status = 'answered', answer = ?, answered_at = ?
    WHERE question_id = ? AND status = 'pending'
  `).run(answer, now, question_id);
  if (result.changes === 0) return null;
  return getQuestionById(question_id);
}

/**
 * Check if a (uidvalidity, uid) has an answered question (i.e. the user
 * has provided an answer that should be delivered with the next /next).
 */
export function getAnsweredForUid(uidvalidity: number, uid: number): PendingQuestion | null {
  return (db.prepare(
    "SELECT * FROM pending_questions WHERE uidvalidity = ? AND uid = ? AND status = 'answered' ORDER BY answered_at DESC LIMIT 1"
  ).get(uidvalidity, uid) as PendingQuestion) || null;
}

/**
 * Mark an answered question as "consumed" – i.e. the agent has retrieved
 * the answer via /next and processed the mail. The question stays in the
 * DB for audit, but is no longer returned by getAnsweredForUid.
 * We do this by setting status to 'expired' (it was already answered).
 */
export function consumeAnswer(uidvalidity: number, uid: number): void {
  db.prepare(`
    UPDATE pending_questions SET status = 'expired'
    WHERE uidvalidity = ? AND uid = ? AND status = 'answered'
  `).run(uidvalidity, uid);
}
