import type { ChunkResult, RewriteProvider } from './types.js';
import { RewriteError, cleanModelOutput, normalizeUsage } from './types.js';

export interface OpenAIProviderOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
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

export class OpenAICompatibleProvider implements RewriteProvider {
  readonly name = 'openai';
  readonly model: string;

  constructor(private readonly options: OpenAIProviderOptions) {
    this.model = options.model;
  }

  async rewriteChunk(text: string, signal?: AbortSignal): Promise<ChunkResult> {
    const timeout = AbortSignal.timeout(this.options.timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;

    let response: Response;
    try {
      response = await fetch(`${this.options.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.options.apiKey}`,
        },
        body: JSON.stringify({
          model: this.options.model,
          temperature: 0.35,
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: `Перепиши фрагмент:\n\n${text}` },
          ],
        }),
        signal: combined,
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') {
        throw new RewriteError('Превышено время ожидания ответа модели', true);
      }
      if (error instanceof Error && error.name === 'AbortError') throw error;
      throw new RewriteError(`Не удалось связаться с сервисом обработки: ${String(error)}`, true);
    }

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      const retryable = response.status === 429 || response.status >= 500;
      throw new RewriteError(
        `Сервис обработки вернул ошибку ${response.status}${body ? `: ${body.slice(0, 300)}` : ''}`,
        retryable,
      );
    }

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: unknown;
    };
    const content = payload.choices?.[0]?.message?.content;
    if (!content || !content.trim()) {
      throw new RewriteError('Модель вернула пустой ответ', true);
    }

    const cleaned = cleanModelOutput(content);
    if (!cleaned) throw new RewriteError('Модель вернула пустой ответ', true);
    return { text: cleaned, usage: normalizeUsage(payload.usage) };
  }
}
