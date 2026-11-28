import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { rootCertificates } from 'node:tls';
import { Agent, fetch as undiciFetch, type Dispatcher } from 'undici';
import { redactSecrets } from '../redact.js';
import type { ChunkResult, RewriteProvider } from './types.js';
import { RewriteError, cleanModelOutput, normalizeUsage } from './types.js';

/**
 * Провайдер GigaChat (Сбер).
 *
 * Схема доступа:
 *  1. Ключ авторизации (`GIGACHAT_CRED`) меняется на токен доступа, который живёт 30 минут.
 *  2. Запросы к модели идут с токеном в `Authorization: Bearer …`.
 *  3. На `api.giga.chat` обязателен заголовок `User-Agent`, иначе 403.
 *  4. Нужен корневой сертификат НУЦ Минцифры — проверку TLS не отключаем.
 *
 * Ключ живёт только здесь, на сервере: в браузер он не попадает.
 */

export interface GigaChatOptions {
  /** Ключ авторизации из личного кабинета Studio. */
  credentials: string;
  scope: string;
  model: string;
  oauthUrl: string;
  apiUrl: string;
  /** Путь к PEM-файлу сертификата Минцифры. Если не задан — системные корни. */
  caBundlePath?: string;
  userAgent: string;
  timeoutMs: number;
  maxTokens: number;
}

const SYSTEM_PROMPT = `Ты — редактор академических текстов на русском языке.
Твоя задача — лёгкий рерайт: переписать формулировки так, чтобы текст стал другим по форме, но полностью сохранил смысл.

Жёсткие правила:
1. Пиши только по-русски.
2. Сохрани ВСЕ имена собственные, названия организаций, числа, даты, проценты, цитаты в кавычках, ссылки и аббревиатуры без изменений.
3. Ничего не добавляй от себя: никаких новых фактов, примеров, выводов и оценок.
4. Не сокращай и не расширяй текст: объём должен остаться примерно тем же.
5. Сохрани структуру абзацев и порядок мыслей.
6. Стиль — академический, нейтральный, без канцелярита и без разговорных выражений.
7. Не используй списки, markdown, заголовки и пояснения. Верни только переписанный текст.

Ответ должен содержать исключительно переписанный текст фрагмента.`;

interface TokenResponse {
  access_token?: string;
  expires_at?: number;
}

interface ChatResponse {
  choices?: Array<{
    message?: { content?: string };
    finish_reason?: string;
  }>;
  usage?: unknown;
}

/** Внутренняя ошибка «токен протух» — повод обновить его и повторить запрос один раз. */
class TokenRejected extends Error {}

export class GigaChatProvider implements RewriteProvider {
  readonly name = 'gigachat';
  readonly model: string;

  private token: string | null = null;
  private tokenExpiresAt = 0;
  private pendingToken: Promise<string> | null = null;
  private dispatcher: Dispatcher | null | undefined;

  constructor(private readonly options: GigaChatOptions) {
    this.model = options.model;
  }

  async rewriteChunk(text: string, signal?: AbortSignal): Promise<ChunkResult> {
    try {
      return await this.callChat(text, signal);
    } catch (error) {
      if (!(error instanceof TokenRejected)) throw error;
      this.token = null;
      this.tokenExpiresAt = 0;
      return this.callChat(text, signal);
    }
  }

  // ── Транспорт ────────────────────────────────────────────────────────────

  /**
   * Доверенные корни: системные + сертификат Минцифры.
   * Возвращает null, если дополнительный сертификат не настроен — тогда работаем
   * со стандартным набором Node.
   */
  private getDispatcher(): Dispatcher | null {
    if (this.dispatcher !== undefined) return this.dispatcher;

    const path = this.options.caBundlePath;
    if (!path) {
      this.dispatcher = null;
      return null;
    }

    let extra: string;
    try {
      extra = readFileSync(path, 'utf8');
    } catch {
      throw new RewriteError(
        `Не найден сертификат Минцифры по пути ${path}. Скачайте его с https://www.gosuslugi.ru/crt и положите в папку certs.`,
        false,
      );
    }

    this.dispatcher = new Agent({
      connect: { ca: [...rootCertificates, extra] },
    });
    return this.dispatcher;
  }

  private async request(path: string, init: Parameters<typeof undiciFetch>[1]): Promise<Response> {
    const dispatcher = this.getDispatcher();
    return (await undiciFetch(path, {
      ...init,
      ...(dispatcher ? { dispatcher } : {}),
    })) as unknown as Response;
  }

  private safe(message: string): string {
    return redactSecrets(message, [this.options.credentials, this.token]);
  }

  private fail(status: number, rawMessage: string): RewriteError {
    const details = rawMessage ? `: ${rawMessage.slice(0, 300)}` : '';
    const message = this.safe(details);

    switch (status) {
      case 400:
        return new RewriteError(
          `GigaChat отклонил параметры запроса (400)${message}. Проверьте GIGACHAT_SCOPE и формат ключа авторизации.`,
          false,
        );
      case 401:
        return new RewriteError(
          `GigaChat не принял ключ авторизации (401)${message}. Перевыпустите ключ в личном кабинете Studio и обновите GIGACHAT_CRED.`,
          false,
        );
      case 402:
        return new RewriteError(
          'Закончились бесплатные токены выбранной модели GigaChat (402). Выберите другую модель или пополните баланс.',
          false,
        );
      case 403:
        return new RewriteError(
          `GigaChat запретил доступ (403)${message}. Проверьте, что задан GIGACHAT_SCOPE и установлен сертификат Минцифры.`,
          false,
        );
      case 413:
        return new RewriteError(
          'Фрагмент текста не помещается в контекст модели GigaChat (413). Уменьшите CHUNK_WORDS.',
          false,
        );
      case 422:
        return new RewriteError(`GigaChat не принял запрос (422)${message}.`, false);
      case 429:
        return new RewriteError(
          'GigaChat ограничил частоту запросов (429). Для физических лиц доступен один поток — снижаем параллельность.',
          true,
        );
      default:
        if (status >= 500) {
          return new RewriteError(`GigaChat временно недоступен (${status})${message}.`, true);
        }
        return new RewriteError(`GigaChat вернул ошибку ${status}${message}.`, false);
    }
  }

  // ── Токен ────────────────────────────────────────────────────────────────

  private async getAccessToken(signal?: AbortSignal): Promise<string> {
    if (this.token && Date.now() < this.tokenExpiresAt - 60_000) return this.token;
    // Параллельные фрагменты не должны устраивать гонку за токеном.
    if (!this.pendingToken) {
      this.pendingToken = this.fetchToken(signal).finally(() => {
        this.pendingToken = null;
      });
    }
    return this.pendingToken;
  }

  private async fetchToken(signal?: AbortSignal): Promise<string> {
    const timeout = AbortSignal.timeout(30_000);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;

    let response: Response;
    try {
      response = await this.request(this.options.oauthUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
          RqUID: randomUUID(),
          Authorization: `Basic ${this.options.credentials}`,
          'User-Agent': this.options.userAgent,
        },
        body: new URLSearchParams({ scope: this.options.scope }).toString(),
        signal: combined,
      });
    } catch (error) {
      throw this.transportError(error, 'получении токена');
    }

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw this.fail(response.status, this.extractMessage(body));
    }

    const payload = (await response.json().catch(() => null)) as TokenResponse | null;
    const token = payload?.access_token;
    if (!token) {
      throw new RewriteError('GigaChat не вернул токен доступа. Проверьте ключ авторизации.', false);
    }

    this.token = token;
    // expires_at приходит в миллисекундах.
    this.tokenExpiresAt =
      typeof payload?.expires_at === 'number' && payload.expires_at > 0
        ? payload.expires_at
        : Date.now() + 25 * 60_000;
    return token;
  }

  private extractMessage(body: string): string {
    if (!body) return '';
    try {
      const parsed = JSON.parse(body) as { message?: unknown };
      if (typeof parsed.message === 'string') return parsed.message;
    } catch {
      /* не JSON */
    }
    return body;
  }

  private transportError(error: unknown, stage: string): RewriteError {
    if (error instanceof RewriteError) return error;
    if (error instanceof Error && error.name === 'AbortError') throw error;
    if (error instanceof Error && error.name === 'TimeoutError') {
      return new RewriteError(`GigaChat не ответил вовремя при ${stage}.`, true);
    }

    const raw = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    const text = this.safe(raw);

    if (/CERTIFICATE_VERIFY_FAILED|certificate|self-signed|UNABLE_TO_VERIFY/i.test(text)) {
      return new RewriteError(
        'Не удалось проверить сертификат GigaChat. Скачайте корневой сертификат Минцифры с https://www.gosuslugi.ru/crt и положите в certs/russian_trusted_root_ca.crt, затем перезапустите сервер.',
        false,
      );
    }
    if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT/i.test(text)) {
      return new RewriteError(`Нет связи с GigaChat при ${stage}. Проверьте интернет и адреса API.`, true);
    }
    return new RewriteError(`Ошибка связи с GigaChat при ${stage}: ${text}`, true);
  }

  // ── Запрос к модели ──────────────────────────────────────────────────────

  private async callChat(text: string, signal?: AbortSignal): Promise<ChunkResult> {
    const token = await this.getAccessToken(signal);
    const timeout = AbortSignal.timeout(this.options.timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;

    let response: Response;
    try {
      response = await this.request(`${this.options.apiUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
          // Без User-Agent api.giga.chat отвечает 403.
          'User-Agent': this.options.userAgent,
        },
        body: JSON.stringify({
          model: this.options.model,
          // Системное сообщение ровно одно и первым — иначе 422.
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: `Перепиши фрагмент:\n\n${text}` },
          ],
          temperature: 0.35,
          repetition_penalty: 1.1,
          max_tokens: this.options.maxTokens,
        }),
        signal: combined,
      });
    } catch (error) {
      throw this.transportError(error, 'запросе к модели');
    }

    if (response.status === 401) {
      // Токен мог истечь между запросами — обновим и повторим один раз.
      throw new TokenRejected('token expired');
    }
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw this.fail(response.status, this.extractMessage(body));
    }

    const payload = (await response.json().catch(() => null)) as ChatResponse | null;
    const choice = payload?.choices?.[0];
    const content = choice?.message?.content;

    if (!content || !content.trim()) {
      throw new RewriteError('GigaChat вернул пустой ответ. Попробуйте ещё раз.', true);
    }
    if (choice?.finish_reason === 'length') {
      throw new RewriteError(
        'Ответ модели обрезан по лимиту токенов. Уменьшите CHUNK_WORDS, чтобы фрагменты были короче.',
        false,
      );
    }

    const cleaned = cleanModelOutput(content);
    if (!cleaned) throw new RewriteError('GigaChat вернул пустой ответ. Попробуйте ещё раз.', true);
    return { text: cleaned, usage: normalizeUsage(payload?.usage) };
  }
}
