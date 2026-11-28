import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import {
  AuthError,
  formatPhone,
  loginUser,
  logoutSession,
  registerUser,
  sessionCookie,
} from './auth.js';
import { config } from './config.js';
import { deleteDocumentForever } from './db.js';
import { buildDiff } from './diff.js';
import { buildDocx } from './docx.js';
import { getDocument, listDocuments, updateDocument } from './documents.js';
import { checkEntities, type MissingEntity } from './entities.js';
import { cancelJob, getJob, publicJob, startRewriteJob } from './jobs.js';
import { extractText, ParseError } from './parsers.js';
import { describeProvider } from './rewrite/index.js';
import { countWords, cyrillicShare, titleFromText } from './text.js';
import { estimateUniqueness } from './uniqueness.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxFileBytes, files: 1 },
});

const router = Router();

type Handler = (req: Request, res: Response) => Promise<void> | void;

function wrap(handler: Handler) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(handler(req, res)).catch(next);
  };
}

function fail(res: Response, status: number, message: string): void {
  res.status(status).json({ message });
}

/** Закрывает маршрут для всех, кто не вошёл. */
function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    fail(res, 401, 'Нужно войти в аккаунт.');
    return;
  }
  next();
}

function publicUser(user: { id: string; phone: string; createdAt: string }) {
  return {
    id: user.id,
    phone: user.phone,
    phoneFormatted: formatPhone(user.phone),
    createdAt: user.createdAt,
  };
}

function setSessionCookie(res: Response, token: string): void {
  res.cookie(sessionCookie.name, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: sessionCookie.maxAgeMs,
    // В локальной разработке HTTPS нет, поэтому secure включаем только в production.
    secure: process.env.NODE_ENV === 'production',
  });
}

function clearSessionCookie(res: Response): void {
  res.clearCookie(sessionCookie.name, { path: '/' });
}

// ── Регистрация и вход (доступны без авторизации) ─────────────────────────

router.post(
  '/auth/register',
  wrap(async (req, res) => {
    const body = req.body as { phone?: unknown; password?: unknown };
    const phone = typeof body.phone === 'string' ? body.phone : '';
    const password = typeof body.password === 'string' ? body.password : '';

    try {
      const result = registerUser(phone, password);
      setSessionCookie(res, result.token);
      res.status(201).json({ user: publicUser(result.user) });
    } catch (error) {
      if (error instanceof AuthError) {
        fail(res, error.status, error.message);
        return;
      }
      throw error;
    }
  }),
);

router.post(
  '/auth/login',
  wrap(async (req, res) => {
    const body = req.body as { phone?: unknown; password?: unknown };
    const phone = typeof body.phone === 'string' ? body.phone : '';
    const password = typeof body.password === 'string' ? body.password : '';

    try {
      const result = loginUser(phone, password);
      setSessionCookie(res, result.token);
      res.json({ user: publicUser(result.user) });
    } catch (error) {
      if (error instanceof AuthError) {
        fail(res, error.status, error.message);
        return;
      }
      throw error;
    }
  }),
);

router.post('/auth/logout', (req, res) => {
  const token = req.cookies?.[sessionCookie.name];
  if (typeof token === 'string') logoutSession(token);
  clearSessionCookie(res);
  res.json({ ok: true });
});

router.get('/auth/me', (req, res) => {
  if (!req.user) {
    fail(res, 401, 'Нужно войти в аккаунт.');
    return;
  }
  res.json({ user: publicUser(req.user) });
});

// ── Всё остальное только для вошедших ─────────────────────────────────────

router.use(requireAuth);

router.get('/health', (_req, res) => {
  res.json({
    ok: true,
    provider: describeProvider(),
    limits: {
      maxWords: config.maxWords,
      maxFileBytes: config.maxFileBytes,
      chunkWords: config.chunkWords,
      concurrency: config.concurrency,
    },
  });
});

router.post(
  '/upload',
  (req, res, next) => {
    upload.single('file')(req, res, (error: unknown) => {
      if (!error) return next();
      if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
        fail(res, 413, `Файл больше ${Math.round(config.maxFileBytes / (1024 * 1024))} МБ.`);
        return;
      }
      fail(res, 400, 'Не удалось принять файл.');
    });
  },
  wrap(async (req, res) => {
    const file = req.file;
    if (!file) {
      fail(res, 400, 'Файл не выбран.');
      return;
    }

    let parsed;
    try {
      parsed = await extractText(file.originalname, file.buffer);
    } catch (error) {
      if (error instanceof ParseError) {
        fail(res, 422, error.message);
        return;
      }
      throw error;
    }

    const wordCount = countWords(parsed.text);
    if (wordCount > config.maxWords) {
      fail(
        res,
        422,
        `В файле ${wordCount.toLocaleString('ru-RU')} слов — больше лимита в ${config.maxWords.toLocaleString('ru-RU')}. Разделите текст на части.`,
      );
      return;
    }

    res.json({
      text: parsed.text,
      title: titleFromText(parsed.text),
      filename: parsed.filename,
      kind: parsed.kind,
      wordCount,
    });
  }),
);

router.post(
  '/rewrite',
  wrap(async (req, res) => {
    const body = req.body as { text?: unknown; title?: unknown };
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    const title = typeof body.title === 'string' ? body.title : undefined;

    if (!text) {
      fail(res, 400, 'Вставьте текст, который нужно обработать.');
      return;
    }
    const wordCount = countWords(text);
    if (wordCount < 10) {
      fail(res, 400, 'Слишком короткий текст: нужно хотя бы 10 слов.');
      return;
    }
    if (wordCount > config.maxWords) {
      fail(
        res,
        413,
        `Текст больше ${config.maxWords.toLocaleString('ru-RU')} слов. Разделите его на части — так обработка будет быстрее и точнее.`,
      );
      return;
    }
    if (cyrillicShare(text) < 0.5) {
      fail(res, 422, 'Сервис работает только с русским языком. Проверьте текст.');
      return;
    }

    const job = startRewriteJob(req.userId, text, title, {
      clientIp: req.ip ?? '',
      userAgent: req.headers['user-agent'] ?? '',
    });
    res.status(202).json({ jobId: job.id, total: job.total });
  }),
);

router.get(
  '/rewrite/:id',
  wrap(async (req, res) => {
    const job = getJob(req.params.id, req.userId);
    if (!job) {
      fail(res, 404, 'Задача не найдена или устарела.');
      return;
    }
    res.json(publicJob(job));
  }),
);

router.post(
  '/rewrite/:id/cancel',
  wrap(async (req, res) => {
    const cancelled = cancelJob(req.params.id, req.userId);
    if (!cancelled) {
      fail(res, 409, 'Обработка уже завершена.');
      return;
    }
    res.json({ ok: true });
  }),
);

router.get(
  '/documents',
  wrap(async (req, res) => {
    res.json({ documents: listDocuments(req.userId) });
  }),
);

router.get(
  '/documents/:id',
  wrap(async (req, res) => {
    const document = getDocument(req.params.id, req.userId);
    if (!document) {
      fail(res, 404, 'Документ не найден.');
      return;
    }
    res.json(document);
  }),
);

router.patch(
  '/documents/:id',
  wrap(async (req, res) => {
    const body = req.body as { title?: unknown; result?: unknown };
    const document = getDocument(req.params.id, req.userId);
    if (!document) {
      fail(res, 404, 'Документ не найден.');
      return;
    }

    const patch: Parameters<typeof updateDocument>[2] = {};

    if (typeof body.title === 'string') {
      const title = body.title.trim();
      if (!title) {
        fail(res, 400, 'Название не может быть пустым.');
        return;
      }
      patch.title = title.slice(0, 200);
    }

    if (typeof body.result === 'string') {
      const result = body.result.trim();
      if (!result) {
        fail(res, 400, 'Результат не может быть пустым.');
        return;
      }
      const wordCount = countWords(result);
      if (wordCount > config.maxWords * 2) {
        fail(res, 413, 'Слишком длинный текст для сохранения.');
        return;
      }
      const diff = buildDiff(document.source, result);
      const uniqueness = estimateUniqueness(document.source, result);
      const entities = checkEntities(document.source, result);

      patch.result = result;
      patch.diff = diff.blocks;
      patch.uniqueness = uniqueness.score;
      patch.changedRatio = diff.totalWords > 0 ? diff.changedWords / diff.totalWords : 0;
      patch.wordCount = wordCount;
      patch.missingEntities = entities.missing as MissingEntity[];
    }

    const updated = updateDocument(req.params.id, req.userId, patch);
    if (!updated) {
      fail(res, 404, 'Документ не найден.');
      return;
    }
    res.json(updated);
  }),
);

router.delete(
  '/documents/:id',
  wrap(async (req, res) => {
    const deleted = deleteDocumentForever(req.params.id, req.userId);
    if (!deleted) {
      fail(res, 404, 'Документ не найден.');
      return;
    }
    res.json({ ok: true });
  }),
);

router.get(
  '/documents/:id/docx',
  wrap(async (req, res) => {
    const document = getDocument(req.params.id, req.userId);
    if (!document) {
      fail(res, 404, 'Документ не найден.');
      return;
    }

    const buffer = await buildDocx(document.result);
    const safeName = document.title
      .replace(/[\\/:*?"<>|]+/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80) || 'text';

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="text.docx"; filename*=UTF-8''${encodeURIComponent(`${safeName}.docx`)}`,
    );
    res.setHeader('Content-Length', String(buffer.length));
    res.end(buffer);
  }),
);

export const api = router;
