import { redactSecrets } from '../redact.js';

/**
 * Минимальный клиент VK API.
 *
 * Ключ доступа передаётся в теле POST-запроса, а не в URL, и никогда не
 * попадает в сообщения об ошибках и логи. Все исходящие тексты прогоняются
 * через redactSecrets — на случай, если VK вернёт токен в описании ошибки.
 */

export const VK_API_BASE = 'https://api.vk.com/method';

export interface VkApiOptions {
  token: string;
  apiVersion: string;
  baseUrl?: string;
  timeoutMs?: number;
}

export interface VkApiErrorPayload {
  error_code?: number;
  error_msg?: string;
}

export class VkApiError extends Error {
  constructor(
    message: string,
    readonly code: number,
  ) {
    super(message);
    this.name = 'VkApiError';
  }
}

export interface VkApiLike {
  call<T>(method: string, params?: Record<string, string | number>): Promise<T>;
}

export class VkApi implements VkApiLike {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(private readonly options: VkApiOptions) {
    this.baseUrl = (options.baseUrl ?? VK_API_BASE).replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? 30_000;
  }

  /** Скрывает токен, если он случайно оказался в тексте. */
  private safe(text: string): string {
    return redactSecrets(text, [this.options.token]);
  }

  async call<T>(method: string, params: Record<string, string | number> = {}): Promise<T> {
    const body = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) body.set(key, String(value));
    body.set('access_token', this.options.token);
    body.set('v', this.options.apiVersion);

    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') {
        throw new VkApiError(`VK API ${method}: превышено время ожидания.`, -1);
      }
      const reason = error instanceof Error ? error.message : String(error);
      throw new VkApiError(this.safe(`VK API ${method}: нет связи (${reason}).`), -1);
    }

    if (!response.ok) {
      throw new VkApiError(this.safe(`VK API ${method}: HTTP ${response.status}.`), response.status);
    }

    const payload = (await response.json().catch(() => null)) as
      | { response?: T; error?: VkApiErrorPayload }
      | null;

    if (!payload) {
      throw new VkApiError(`VK API ${method}: пустой ответ.`, -1);
    }

    if (payload.error) {
      const code = Number(payload.error.error_code ?? -1);
      const message = payload.error.error_msg ?? 'неизвестная ошибка';
      throw new VkApiError(this.safe(`VK API ${method}: ${message} (код ${code}).`), code);
    }

    return payload.response as T;
  }
}

// ── Long Poll ──────────────────────────────────────────────────────────────

export interface LongPollServer {
  server: string;
  key: string;
  ts: string;
}

export interface LongPollUpdate {
  type: string;
  object?: unknown;
  group_id?: number;
  event_id?: string;
}

interface LongPollResponse {
  ts?: string;
  updates?: LongPollUpdate[];
  failed?: number;
}

export interface LongPollOptions {
  wait: number;
  onUpdate: (update: LongPollUpdate) => void | Promise<void>;
  onError?: (error: unknown) => void;
  /** Задержка перед повтором после сбоя, мс. */
  retryDelayMs?: number;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Цикл Long Poll API сообщества.
 *
 * `failed` в ответе означает, что нужно обновить ts (1), получить новый key (2)
 * или переподключиться к другому серверу (3). Ошибки сети не роняют процесс:
 * цикл ждёт и пробует снова, увеличивая паузу.
 */
export class VkLongPoll {
  private running = false;
  private loop: Promise<void> | null = null;
  private state: LongPollServer | null = null;

  constructor(
    private readonly api: VkApiLike,
    private readonly groupId: number,
    private readonly options: LongPollOptions,
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.loop = this.run();
  }

  async stop(): Promise<void> {
    this.running = false;
    await this.loop?.catch(() => undefined);
    this.loop = null;
  }

  get isRunning(): boolean {
    return this.running;
  }

  private async ensureServer(): Promise<LongPollServer> {
    if (this.state) return this.state;
    const data = await this.api.call<LongPollServer>('groups.getLongPollServer', {
      group_id: this.groupId,
    });
    if (!data?.server || !data.key || !data.ts) {
      throw new Error('VK Long Poll: сервер не вернул параметры подключения.');
    }
    this.state = { server: data.server, key: data.key, ts: String(data.ts) };
    return this.state;
  }

  private async check(state: LongPollServer): Promise<LongPollResponse> {
    const url =
      `${state.server}?act=a_check` +
      `&key=${encodeURIComponent(state.key)}` +
      `&ts=${encodeURIComponent(state.ts)}` +
      `&wait=${this.options.wait}`;

    const response = await fetch(url, {
      // Long Poll держит соединение до `wait` секунд — даём запас.
      signal: AbortSignal.timeout((this.options.wait + 30) * 1000),
    });

    if (!response.ok) {
      throw new Error(`VK Long Poll: HTTP ${response.status}.`);
    }

    return (await response.json()) as LongPollResponse;
  }

  private async run(): Promise<void> {
    let failures = 0;

    while (this.running) {
      try {
        const state = await this.ensureServer();
        const data = await this.check(state);

        if (data.failed === 1) {
          // ts устарел — сервер прислал актуальное значение.
          if (data.ts) state.ts = String(data.ts);
          continue;
        }
        if (data.failed === 2 || data.failed === 3) {
          // 2 — устарел key, 3 — недоступен сервер: подключаемся заново.
          this.state = null;
          continue;
        }

        if (data.ts) state.ts = String(data.ts);
        failures = 0;

        for (const update of data.updates ?? []) {
          if (!this.running) break;
          try {
            await this.options.onUpdate(update);
          } catch (error) {
            this.options.onError?.(error);
          }
        }
      } catch (error) {
        if (!this.running) break;
        failures += 1;
        this.options.onError?.(error);
        this.state = null;
        const delay = Math.min((this.options.retryDelayMs ?? 1000) * 2 ** (failures - 1), 60_000);
        await sleep(delay);
      }
    }
  }
}
