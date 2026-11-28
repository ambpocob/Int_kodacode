import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';

fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });

export const db = new DatabaseSync(config.dbPath);

// secure_delete перезаписывает освобождённые страницы нулями — требование
// «безопасного удаления» из ТЗ (п. 10): восстановить текст после DELETE нельзя.
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA secure_delete = ON;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL
  );

  -- Зарегистрированные пользователи. Пароль хранится только как scrypt-хэш.
  -- Телефон — в нормализованном виде (только цифры), подтверждение по SMS не требуется.
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    phone TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  -- Серверные сессии входа. В базе лежит SHA-256 от токена, а не сам токен:
  -- утечка файла БД не даёт готовых cookie.
  CREATE TABLE IF NOT EXISTS auth_sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS auth_sessions_user_idx
    ON auth_sessions(user_id);

  CREATE TABLE IF NOT EXISTS documents (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    source_text TEXT NOT NULL,
    rewritten_text TEXT NOT NULL,
    diff_json TEXT NOT NULL,
    uniqueness INTEGER NOT NULL DEFAULT 0,
    source_repetition INTEGER NOT NULL DEFAULT 0,
    changed_ratio REAL NOT NULL DEFAULT 0,
    word_count INTEGER NOT NULL,
    missing_entities_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'ready'
  );

  -- Учёт запросов для внутренней статистики: кто, когда и сколько токенов потратил.
  -- Тексты сюда не пишутся — только метаданные и расход.
  CREATE TABLE IF NOT EXISTS rewrite_requests (
    id TEXT PRIMARY KEY,
    job_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    client_ip TEXT NOT NULL DEFAULT '',
    user_agent TEXT NOT NULL DEFAULT '',
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'running',
    word_count INTEGER NOT NULL DEFAULT 0,
    chunk_count INTEGER NOT NULL DEFAULT 0,
    prompt_tokens INTEGER NOT NULL DEFAULT 0,
    completion_tokens INTEGER NOT NULL DEFAULT 0,
    total_tokens INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    finished_at TEXT
  );
`);

/**
 * Миграция старых баз: до появления регистрации владельцем был анонимный
 * идентификатор сессии. Переименовываем колонку, данные не теряем.
 */
function renameLegacyColumn(table: string, from: string, to: string): void {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as unknown as Array<{ name: string }>;
  const hasFrom = columns.some((column) => column.name === from);
  const hasTo = columns.some((column) => column.name === to);
  if (hasFrom && !hasTo) {
    db.exec(`ALTER TABLE ${table} RENAME COLUMN ${from} TO ${to}`);
  }
}

renameLegacyColumn('documents', 'session_id', 'user_id');
renameLegacyColumn('rewrite_requests', 'session_id', 'user_id');
renameLegacyColumn('users', 'email', 'phone');

// Индексы создаём только после миграции: иначе на старой базе SQLite
// не найдёт колонку user_id.
db.exec(`
  DROP INDEX IF EXISTS documents_session_idx;

  CREATE INDEX IF NOT EXISTS documents_user_idx
    ON documents(user_id, created_at DESC);

  CREATE INDEX IF NOT EXISTS rewrite_requests_created_idx
    ON rewrite_requests(created_at DESC);
`);

export interface DocumentRow {
  id: string;
  user_id: string;
  title: string;
  created_at: string;
  updated_at: string;
  source_text: string;
  rewritten_text: string;
  diff_json: string;
  uniqueness: number;
  source_repetition: number;
  changed_ratio: number;
  word_count: number;
  missing_entities_json: string;
  status: string;
}

export function ensureSession(id: string): void {
  db.prepare('INSERT OR IGNORE INTO sessions (id, created_at) VALUES (?, ?)').run(id, new Date().toISOString());
}

export function sessionExists(id: string): boolean {
  return Boolean(db.prepare('SELECT 1 AS ok FROM sessions WHERE id = ?').get(id));
}

/**
 * Полное физическое удаление документа в рамках сессии.
 * Никаких soft-delete, кэшей и резервных копий не держим.
 */
export function deleteDocumentForever(id: string, userId: string): boolean {
  const result = db.prepare('DELETE FROM documents WHERE id = ? AND user_id = ?').run(id, userId);
  if (Number(result.changes) === 0) return false;
  scrubStorage();
  return true;
}

/**
 * Затирает следы удалённых строк на диске.
 *
 * `secure_delete` зануляет содержимое освобождённых ячеек, но в режиме WAL
 * прежние версии страниц живут в `-wal`. Поэтому после DELETE нужно перенести
 * журнал в основной файл и обрезать его, а затем пересобрать базу (VACUUM),
 * чтобы свободные страницы не остались в файле. Checkpoint может вернуть BUSY,
 * если базу в этот момент читает другой запрос — повторяем несколько раз.
 */
function scrubStorage(): void {
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get() as
      | { busy?: number; log?: number; checkpointed?: number }
      | undefined;
    if (!row?.busy) break;
    // Небольшая пауза: активное чтение обычно завершается за миллисекунды.
    const until = Date.now() + 20;
    while (Date.now() < until) {
      /* ожидание */
    }
  }

  db.exec('VACUUM');

  // VACUUM в WAL-режиме снова пишет страницы в журнал — обрезаем его ещё раз.
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get() as { busy?: number } | undefined;
    if (!row?.busy) break;
    const until = Date.now() + 20;
    while (Date.now() < until) {
      /* ожидание */
    }
  }
}
