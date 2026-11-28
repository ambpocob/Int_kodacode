import fs from 'node:fs';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import express, { type NextFunction, type Request, type Response } from 'express';
import { api } from './api.js';
import { sessionCookie, userByToken } from './auth.js';
import { config } from './config.js';

/**
 * Собирает Express-приложение.
 * Вынесено из index.ts, чтобы HTTP-тесты поднимали приложение без прослушивания порта.
 */
export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '4mb' }));
  app.use(cookieParser());

  /**
   * Определяем пользователя по cookie сессии.
   * Анонимным посетителям сервис недоступен: прикладные маршруты закрыты requireAuth.
   */
  app.use((req: Request, _res: Response, next: NextFunction) => {
    const token = req.cookies?.[sessionCookie.name];
    if (typeof token === 'string' && token) {
      const user = userByToken(token);
      if (user) {
        req.user = user;
        req.userId = user.id;
      }
    }
    next();
  });

  app.use('/api', api);

  // В production раздаём собранный клиент с того же порта.
  if (fs.existsSync(config.clientDist)) {
    app.use(express.static(config.clientDist, { index: false }));
    app.get('*', (req: Request, res: Response, next: NextFunction) => {
      if (req.path.startsWith('/api')) return next();
      res.sendFile(path.join(config.clientDist, 'index.html'));
    });
  }

  app.use((_req: Request, res: Response) => {
    res.status(404).json({ message: 'Не найдено.' });
  });

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[server]', error);
    const message = error instanceof Error ? error.message : 'Внутренняя ошибка сервера';
    res.status(500).json({ message });
  });

  return app;
}
