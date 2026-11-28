import { randomUUID } from 'node:crypto';
import { db } from './db.js';
import type { TokenUsage } from './rewrite/types.js';

/**
 * Учёт запросов на рерайт: кто, когда и сколько токенов потратил.
 *
 * Хранятся только метаданные (пользователь, IP, браузер, модель, время, расход),
 * текстов пользователя здесь нет. Эту статистику читает бот ВКонтакте.
 */

export type RequestStatus = 'running' | 'done' | 'error' | 'cancelled';

export interface StartRequestInput {
  jobId: string;
  userId: string;
  clientIp: string;
  userAgent: string;
  provider: string;
  model: string;
  wordCount: number;
  chunkCount: number;
}

export interface RequestRow {
  id: string;
  job_id: string;
  user_id: string;
  client_ip: string;
  user_agent: string;
  provider: string;
  model: string;
  status: RequestStatus;
  word_count: number;
  chunk_count: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  created_at: string;
  finished_at: string | null;
}

export function startRequest(input: StartRequestInput): string {
  const id = randomUUID();
  db.prepare(
    `INSERT INTO rewrite_requests (
       id, job_id, user_id, client_ip, user_agent,
       provider, model, status, word_count, chunk_count, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, 'running', ?, ?, ?)`,
  ).run(
    id,
    input.jobId,
    input.userId,
    input.clientIp.slice(0, 64),
    input.userAgent.slice(0, 300),
    input.provider,
    input.model,
    input.wordCount,
    input.chunkCount,
    new Date().toISOString(),
  );
  return id;
}

/** Прибавляет расход одного фрагмента к записи запроса. */
export function recordUsage(requestId: string, usage: TokenUsage | null): void {
  if (!usage || usage.totalTokens <= 0) return;
  db.prepare(
    `UPDATE rewrite_requests
        SET prompt_tokens = prompt_tokens + ?,
            completion_tokens = completion_tokens + ?,
            total_tokens = total_tokens + ?
      WHERE id = ?`,
  ).run(usage.promptTokens, usage.completionTokens, usage.totalTokens, requestId);
}

export function finishRequest(requestId: string, status: RequestStatus): void {
  db.prepare('UPDATE rewrite_requests SET status = ?, finished_at = ? WHERE id = ?').run(
    status,
    new Date().toISOString(),
    requestId,
  );
}

export interface RequestStats {
  total: number;
  done: number;
  failed: number;
  cancelled: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  uniqueUsers: number;
  lastRequestAt: string | null;
}

interface StatsRow {
  total: number | null;
  done: number | null;
  failed: number | null;
  cancelled: number | null;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  total_tokens: number | null;
  unique_users: number | null;
  last_request_at: string | null;
}

/** Сводка по запросам, созданным начиная с `sinceIso` (включительно). */
export function getStats(sinceIso: string): RequestStats {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS done,
              SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS failed,
              SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled,
              SUM(prompt_tokens) AS prompt_tokens,
              SUM(completion_tokens) AS completion_tokens,
              SUM(total_tokens) AS total_tokens,
              COUNT(DISTINCT user_id) AS unique_users,
              MAX(created_at) AS last_request_at
         FROM rewrite_requests
        WHERE created_at >= ?`,
    )
    .get(sinceIso) as unknown as StatsRow | undefined;

  return {
    total: Number(row?.total ?? 0),
    done: Number(row?.done ?? 0),
    failed: Number(row?.failed ?? 0),
    cancelled: Number(row?.cancelled ?? 0),
    promptTokens: Number(row?.prompt_tokens ?? 0),
    completionTokens: Number(row?.completion_tokens ?? 0),
    totalTokens: Number(row?.total_tokens ?? 0),
    uniqueUsers: Number(row?.unique_users ?? 0),
    lastRequestAt: row?.last_request_at ?? null,
  };
}

export interface RequestEntry {
  id: string;
  userId: string;
  /** Телефон пользователя, если аккаунт ещё существует. */
  phone: string | null;
  clientIp: string;
  provider: string;
  model: string;
  status: RequestStatus;
  wordCount: number;
  totalTokens: number;
  createdAt: string;
}

/** Последние запросы — новые сверху. */
export function listRecentRequests(limit: number): RequestEntry[] {
  const safeLimit = Math.min(Math.max(Math.trunc(limit) || 10, 1), 50);
  const rows = db
    .prepare(
      `SELECT r.*, u.phone AS phone
         FROM rewrite_requests r
         LEFT JOIN users u ON u.id = r.user_id
        ORDER BY r.created_at DESC
        LIMIT ?`,
    )
    .all(safeLimit) as unknown as Array<RequestRow & { phone: string | null }>;

  return rows.map((row) => ({
    id: row.id,
    userId: row.user_id,
    phone: row.phone ?? null,
    clientIp: row.client_ip,
    provider: row.provider,
    model: row.model,
    status: row.status,
    wordCount: row.word_count,
    totalTokens: row.total_tokens,
    createdAt: row.created_at,
  }));
}
