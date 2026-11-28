import { randomUUID } from 'node:crypto';
import { db, type DocumentRow } from './db.js';
import type { DiffBlock } from './diff.js';
import type { MissingEntity } from './entities.js';

export interface DocumentSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  wordCount: number;
  uniqueness: number;
  changedRatio: number;
  status: string;
}

export interface DocumentFull extends DocumentSummary {
  source: string;
  result: string;
  diff: DiffBlock[];
  sourceRepetition: number;
  missingEntities: MissingEntity[];
}

export interface CreateDocumentInput {
  userId: string;
  title: string;
  source: string;
  result: string;
  diff: DiffBlock[];
  uniqueness: number;
  sourceRepetition: number;
  changedRatio: number;
  wordCount: number;
  missingEntities: MissingEntity[];
}

export function createDocument(input: CreateDocumentInput): string {
  const id = randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO documents (
       id, user_id, title, created_at, updated_at,
       source_text, rewritten_text, diff_json,
       uniqueness, source_repetition, changed_ratio, word_count,
       missing_entities_json, status
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready')`,
  ).run(
    id,
    input.userId,
    input.title,
    now,
    now,
    input.source,
    input.result,
    JSON.stringify(input.diff),
    input.uniqueness,
    input.sourceRepetition,
    input.changedRatio,
    input.wordCount,
    JSON.stringify(input.missingEntities),
  );
  return id;
}

function toSummary(row: DocumentRow): DocumentSummary {
  return {
    id: row.id,
    title: row.title,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    wordCount: row.word_count,
    uniqueness: row.uniqueness,
    changedRatio: row.changed_ratio,
    status: row.status,
  };
}

export function listDocuments(userId: string, limit = 200): DocumentSummary[] {
  const rows = db
    .prepare('SELECT * FROM documents WHERE user_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(userId, limit) as unknown as DocumentRow[];
  return rows.map(toSummary);
}

function getRow(id: string, userId: string): DocumentRow | null {
  const row = db
    .prepare('SELECT * FROM documents WHERE id = ? AND user_id = ?')
    .get(id, userId) as unknown as DocumentRow | undefined;
  return row ?? null;
}

export function getDocument(id: string, userId: string): DocumentFull | null {
  const row = getRow(id, userId);
  if (!row) return null;

  let diff: DiffBlock[] = [];
  try {
    diff = JSON.parse(row.diff_json) as DiffBlock[];
  } catch {
    diff = [];
  }
  let missingEntities: MissingEntity[] = [];
  try {
    missingEntities = JSON.parse(row.missing_entities_json) as MissingEntity[];
  } catch {
    missingEntities = [];
  }

  return {
    ...toSummary(row),
    source: row.source_text,
    result: row.rewritten_text,
    diff,
    sourceRepetition: row.source_repetition,
    missingEntities,
  };
}

export function documentExists(id: string, userId: string): boolean {
  return Boolean(db.prepare('SELECT 1 AS ok FROM documents WHERE id = ? AND user_id = ?').get(id, userId));
}

export interface UpdateDocumentInput {
  title?: string;
  result?: string;
  diff?: DiffBlock[];
  uniqueness?: number;
  changedRatio?: number;
  wordCount?: number;
  missingEntities?: MissingEntity[];
}

export function updateDocument(id: string, userId: string, input: UpdateDocumentInput): DocumentFull | null {
  const row = getRow(id, userId);
  if (!row) return null;

  const next = {
    title: input.title?.trim() || row.title,
    rewritten: input.result ?? row.rewritten_text,
    diff: input.diff ? JSON.stringify(input.diff) : row.diff_json,
    uniqueness: input.uniqueness ?? row.uniqueness,
    changedRatio: input.changedRatio ?? row.changed_ratio,
    wordCount: input.wordCount ?? row.word_count,
    missing: input.missingEntities ? JSON.stringify(input.missingEntities) : row.missing_entities_json,
    updatedAt: new Date().toISOString(),
  };

  db.prepare(
    `UPDATE documents
        SET title = ?, rewritten_text = ?, diff_json = ?, uniqueness = ?,
            changed_ratio = ?, word_count = ?, missing_entities_json = ?, updated_at = ?
      WHERE id = ? AND user_id = ?`,
  ).run(
    next.title,
    next.rewritten,
    next.diff,
    next.uniqueness,
    next.changedRatio,
    next.wordCount,
    next.missing,
    next.updatedAt,
    id,
    userId,
  );

  return getDocument(id, userId);
}
