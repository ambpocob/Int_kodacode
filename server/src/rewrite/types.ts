/** Общий контракт провайдера рерайта: один фрагмент на вход, один — на выход. */

/** Расход токенов модели на один запрос. */
export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

/** Результат обработки фрагмента: текст и, если сервис его сообщил, расход токенов. */
export interface ChunkResult {
  text: string;
  usage: TokenUsage | null;
}

export interface RewriteProvider {
  readonly name: string;
  /** Имя модели для статистики. Не содержит секретов. */
  readonly model: string;
  /** Переписать один фрагмент. Должен бросать ошибку при неудаче. */
  rewriteChunk(text: string, signal?: AbortSignal): Promise<ChunkResult>;
}

export class RewriteError extends Error {
  constructor(
    message: string,
    readonly retryable = true,
  ) {
    super(message);
    this.name = 'RewriteError';
  }
}

function toCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

/**
 * Приводит блок `usage` из ответа модели к единому виду.
 * Разные шлюзы называют поля по-разному, поэтому читаем несколько вариантов.
 */
export function normalizeUsage(raw: unknown): TokenUsage | null {
  if (!raw || typeof raw !== 'object') return null;
  const source = raw as Record<string, unknown>;

  const promptTokens = toCount(source.prompt_tokens ?? source.promptTokens ?? source.input_tokens);
  const completionTokens = toCount(
    source.completion_tokens ?? source.completionTokens ?? source.output_tokens,
  );
  const explicitTotal = toCount(source.total_tokens ?? source.totalTokens);
  const totalTokens = explicitTotal || promptTokens + completionTokens;

  if (totalTokens === 0) return null;
  return { promptTokens, completionTokens, totalTokens };
}

/** Срезает markdown-обёртки и служебные преамбулы, которые любят добавлять модели. */
export function cleanModelOutput(raw: string): string {
  let text = raw.trim();
  const fence = text.match(/^```(?:[a-zа-я]*)?\n([\s\S]*?)\n```$/i);
  if (fence) text = fence[1].trim();

  text = text.replace(
    /^(?:вот|готовый|переписанный|результат)[^\n:]{0,60}:\s*\n+/i,
    '',
  );
  return text.trim();
}
