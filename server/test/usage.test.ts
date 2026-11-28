import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dbPath = path.resolve(here, '..', 'data', 'test-usage.db');

// Изолированная база: config читает DB_PATH при импорте, поэтому env
// выставляем до динамического импорта модулей.
process.env.DB_PATH = 'server/data/test-usage.db';
process.env.LLM_PROVIDER = 'mock';

for (const suffix of ['', '-wal', '-shm']) {
  fs.rmSync(dbPath + suffix, { force: true });
}

const { startRequest, recordUsage, finishRequest, getStats, listRecentRequests } = await import(
  '../src/usage.js'
);
const { db } = await import('../src/db.js');

test.after(() => {
  try {
    db.close();
  } catch {
    /* уже закрыта */
  }
  for (const suffix of ['', '-wal', '-shm']) {
    fs.rmSync(dbPath + suffix, { force: true });
  }
});

const ALL_TIME = '1970-01-01T00:00:00.000Z';

function start(userId: string, ip = '127.0.0.1') {
  return startRequest({
    jobId: `job-${userId}`,
    userId,
    clientIp: ip,
    userAgent: 'test-agent',
    provider: 'gigachat',
    model: 'GigaChat-2',
    wordCount: 120,
    chunkCount: 2,
  });
}

test('учёт запросов: старт, расход токенов и завершение', () => {
  const requestId = start('user-a', '10.0.0.1');

  let stats = getStats(ALL_TIME);
  assert.equal(stats.total, 1);
  assert.equal(stats.done, 0);
  assert.equal(stats.totalTokens, 0, 'пока не пришёл ответ — расхода нет');

  recordUsage(requestId, { promptTokens: 100, completionTokens: 40, totalTokens: 140 });
  recordUsage(requestId, { promptTokens: 50, completionTokens: 10, totalTokens: 60 });
  finishRequest(requestId, 'done');

  stats = getStats(ALL_TIME);
  assert.equal(stats.total, 1);
  assert.equal(stats.done, 1);
  assert.equal(stats.promptTokens, 150);
  assert.equal(stats.completionTokens, 50);
  assert.equal(stats.totalTokens, 200);
  assert.equal(stats.uniqueUsers, 1);
  assert.ok(stats.lastRequestAt);
});

test('учёт запросов: несколько сессий и статусы', () => {
  const failed = start('user-b', '10.0.0.2');
  finishRequest(failed, 'error');

  const cancelled = start('user-c', '10.0.0.3');
  finishRequest(cancelled, 'cancelled');

  const stats = getStats(ALL_TIME);
  assert.equal(stats.total, 3);
  assert.equal(stats.done, 1);
  assert.equal(stats.failed, 1);
  assert.equal(stats.cancelled, 1);
  assert.equal(stats.uniqueUsers, 3);
});

test('учёт запросов: recordUsage игнорирует пустой расход', () => {
  const before = getStats(ALL_TIME).totalTokens;
  const requestId = start('user-d');
  recordUsage(requestId, null);
  recordUsage(requestId, { promptTokens: 0, completionTokens: 0, totalTokens: 0 });
  finishRequest(requestId, 'done');
  assert.equal(getStats(ALL_TIME).totalTokens, before);
});

test('учёт запросов: последние запросы содержат кто, когда и сколько токенов', () => {
  const entries = listRecentRequests(10);
  assert.ok(entries.length >= 4);

  const latest = entries[0];
  assert.ok(latest.userId.startsWith('user-'));
  assert.ok(latest.createdAt);
  assert.equal(typeof latest.totalTokens, 'number');
  assert.equal(latest.model, 'GigaChat-2');
  assert.ok(latest.clientIp.length > 0);
});

test('учёт запросов: getStats учитывает границу периода', () => {
  const future = new Date(Date.now() + 60_000).toISOString();
  const stats = getStats(future);
  assert.equal(stats.total, 0);
});
