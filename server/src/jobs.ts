import { randomUUID } from 'node:crypto';
import { config } from './config.js';
import { buildDiff } from './diff.js';
import { createDocument } from './documents.js';
import { checkEntities } from './entities.js';
import { getProvider, RewriteError } from './rewrite/index.js';
import { chunkText, countWords, titleFromText } from './text.js';
import { estimateUniqueness } from './uniqueness.js';
import { finishRequest, recordUsage, startRequest } from './usage.js';

export type JobStatus = 'running' | 'done' | 'error' | 'cancelled';

export interface Job {
  id: string;
  userId: string;
  status: JobStatus;
  done: number;
  total: number;
  requestId?: string;
  error?: string;
  documentId?: string;
  cancelled: boolean;
  controller: AbortController;
  createdAt: number;
}

const jobs = new Map<string, Job>();

// Забываем завершённые задачи через час — клиент к этому времени уже забрал результат.
const jobSweeper = setInterval(() => {
  const cutoff = Date.now() - 60 * 60 * 1000;
  for (const [id, job] of jobs) {
    if (job.status !== 'running' && job.createdAt < cutoff) jobs.delete(id);
  }
}, 10 * 60 * 1000);
jobSweeper.unref();

export function getJob(id: string, userId: string): Job | null {
  const job = jobs.get(id);
  if (!job || job.userId !== userId) return null;
  return job;
}

export function cancelJob(id: string, userId: string): boolean {
  const job = getJob(id, userId);
  if (!job || job.status !== 'running') return false;
  job.cancelled = true;
  job.controller.abort();
  return true;
}

export interface PublicJob {
  id: string;
  status: JobStatus;
  done: number;
  total: number;
  error?: string;
  documentId?: string;
}

export function publicJob(job: Job): PublicJob {
  return {
    id: job.id,
    status: job.status,
    done: job.done,
    total: job.total,
    error: job.error,
    documentId: job.documentId,
  };
}

async function withRetry<T>(task: () => Promise<T>, isCancelled: () => boolean, attempts = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (isCancelled()) throw new Error('cancelled');
    try {
      return await task();
    } catch (error) {
      if (isCancelled()) throw new Error('cancelled');
      lastError = error;
      const retryable = error instanceof RewriteError ? error.retryable : true;
      if (!retryable || attempt === attempts - 1) break;
      await new Promise((resolve) => setTimeout(resolve, 600 * 2 ** attempt));
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

/** От клиента нужны только данные для статистики запросов. */
export interface RequestMeta {
  clientIp: string;
  userAgent: string;
}

export function startRewriteJob(
  userId: string,
  text: string,
  requestedTitle?: string,
  meta: RequestMeta = { clientIp: '', userAgent: '' },
): Job {
  const chunks = chunkText(text, config.chunkWords);
  const job: Job = {
    id: randomUUID(),
    userId,
    status: 'running',
    done: 0,
    total: chunks.length,
    cancelled: false,
    controller: new AbortController(),
    createdAt: Date.now(),
  };
  jobs.set(job.id, job);

  try {
    const provider = getProvider();
    job.requestId = startRequest({
      jobId: job.id,
      userId,
      clientIp: meta.clientIp,
      userAgent: meta.userAgent,
      provider: provider.name,
      model: provider.model,
      wordCount: countWords(text),
      chunkCount: chunks.length,
    });
  } catch (error) {
    // Учёт не должен ронять обработку текста.
    console.error('[usage] не удалось начать запись запроса:', error instanceof Error ? error.message : error);
  }

  void runJob(job, chunks, text, requestedTitle).catch((error) => {
    const status: JobStatus = job.cancelled ? 'cancelled' : 'error';
    job.status = status;
    if (job.requestId) {
      try {
        finishRequest(job.requestId, status);
      } catch (usageError) {
        console.error('[usage] не удалось завершить запись:', usageError instanceof Error ? usageError.message : usageError);
      }
    }
    if (!job.cancelled) {
      job.error = error instanceof Error ? error.message : 'Не удалось обработать текст';
    }
  });

  return job;
}

async function runJob(job: Job, chunks: string[], source: string, requestedTitle?: string): Promise<void> {
  const provider = getProvider();
  const results = new Array<string>(chunks.length);
  let cursor = 0;

  const worker = async () => {
    for (;;) {
      if (job.cancelled) return;
      const index = cursor++;
      if (index >= chunks.length) return;

      const rewritten = await withRetry(
        () => provider.rewriteChunk(chunks[index], job.controller.signal),
        () => job.cancelled,
      );
      results[index] = rewritten.text.trim();
      if (job.requestId) {
        try {
          recordUsage(job.requestId, rewritten.usage);
        } catch (usageError) {
          console.error('[usage] не удалось записать расход:', usageError instanceof Error ? usageError.message : usageError);
        }
      }
      job.done += 1;
    }
  };

  const workers = Array.from({ length: Math.min(config.concurrency, chunks.length) }, worker);
  await Promise.all(workers);

  if (job.cancelled) {
    job.status = 'cancelled';
    return;
  }

  const result = results.filter(Boolean).join('\n\n').trim();
  if (!result) throw new Error('Модель не вернула текст. Попробуйте ещё раз.');

  const diff = buildDiff(source, result);
  const uniqueness = estimateUniqueness(source, result);
  const entities = checkEntities(source, result);
  const changedRatio = diff.totalWords > 0 ? diff.changedWords / diff.totalWords : 0;

  job.documentId = createDocument({
    userId: job.userId,
    title: requestedTitle?.trim() || titleFromText(source),
    source,
    result,
    diff: diff.blocks,
    uniqueness: uniqueness.score,
    sourceRepetition: uniqueness.sourceRepetition,
    changedRatio,
    wordCount: countWords(result),
    missingEntities: entities.missing,
  });

  job.status = 'done';

  if (job.requestId) {
    try {
      finishRequest(job.requestId, 'done');
    } catch (usageError) {
      console.error('[usage] не удалось завершить запись:', usageError instanceof Error ? usageError.message : usageError);
    }
  }
}
