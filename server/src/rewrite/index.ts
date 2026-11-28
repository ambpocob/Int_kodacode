import { config } from '../config.js';
import { GigaChatProvider } from './gigachat.js';
import { MockProvider } from './mock.js';
import { OpenAICompatibleProvider } from './openai.js';
import { RewriteError, type ChunkResult, type RewriteProvider } from './types.js';

export type { ChunkResult, RewriteProvider, TokenUsage } from './types.js';
export { RewriteError } from './types.js';

let cached: RewriteProvider | null = null;

function createProvider(): RewriteProvider {
  if (config.provider === 'gigachat') {
    if (!config.gigachatCred) {
      // Понятная ошибка вместо тихого перехода на mock: пользователь явно выбрал GigaChat.
      return new MissingCredentialsProvider();
    }
    return new GigaChatProvider({
      credentials: config.gigachatCred,
      scope: config.gigachatScope,
      model: config.gigachatModel,
      oauthUrl: config.gigachatOauthUrl,
      apiUrl: config.gigachatApiUrl,
      caBundlePath: config.caBundlePath,
      userAgent: config.gigachatUserAgent,
      timeoutMs: config.llmTimeoutMs,
      maxTokens: config.gigachatMaxTokens,
    });
  }

  if (config.provider === 'openai') {
    if (!config.llmApiKey) return new MissingCredentialsProvider();
    return new OpenAICompatibleProvider({
      baseUrl: config.llmBaseUrl,
      apiKey: config.llmApiKey,
      model: config.llmModel,
      timeoutMs: config.llmTimeoutMs,
    });
  }

  return new MockProvider();
}

/**
 * Заглушка на случай, когда провайдер выбран, а ключа нет.
 * Не подменяет провайдера молча и не раскрывает никаких значений.
 */
class MissingCredentialsProvider implements RewriteProvider {
  readonly name = 'not-configured';
  readonly model = 'not-configured';

  async rewriteChunk(): Promise<ChunkResult> {
    throw new RewriteError(
      config.provider === 'gigachat'
        ? 'GigaChat не настроен: добавьте ключ авторизации в GIGACHAT_CRED в файле .env и перезапустите сервер.'
        : 'Провайдер не настроен: добавьте LLM_API_KEY в файле .env и перезапустите сервер.',
      false,
    );
  }
}

export function getProvider(): RewriteProvider {
  if (!cached) cached = createProvider();
  return cached;
}

/** Только имя провайдера и модель — никаких ключей и токенов. */
export function describeProvider(): string {
  const current = getProvider();
  if (current.name === 'mock') return current.name;
  return `${current.name}:${current.model}`;
}

/** Диагностика для консоли при старте: факты, а не значения. */
export function providerDiagnostics(): string[] {
  const lines: string[] = [];
  if (config.provider === 'gigachat') {
    lines.push(`  Ключ GIGACHAT_CRED: ${config.gigachatCred ? 'задан' : 'НЕ задан — добавьте в .env'}`);
    lines.push(`  Модель GigaChat: ${config.gigachatModel} (scope ${config.gigachatScope})`);
    lines.push(
      `  Сертификат Минцифры: ${config.caBundlePath ? 'найден' : 'не найден — GigaChat может отклонять TLS-соединение'}`,
    );
  } else if (config.provider === 'openai') {
    lines.push(`  Ключ LLM_API_KEY: ${config.llmApiKey ? 'задан' : 'НЕ задан — добавьте в .env'}`);
  }
  return lines;
}
