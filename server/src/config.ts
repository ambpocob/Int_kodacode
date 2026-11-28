import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Папка пакета `server` (в dev — server/src/.., в prod — server/dist/..). */
export const serverRoot = path.resolve(here, '..');
/** Корень монорепозитория. */
export const projectRoot = path.resolve(serverRoot, '..');

// .env читаем из корня и из папки сервера; отсутствие файла — не ошибка.
for (const candidate of [path.join(projectRoot, '.env'), path.join(serverRoot, '.env')]) {
  try {
    if (fs.existsSync(candidate)) process.loadEnvFile(candidate);
  } catch {
    // Битый .env не должен ронять приложение.
  }
}

function readInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = Number.parseInt(raw, 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function readText(name: string, fallback: string): string {
  const raw = process.env[name]?.trim();
  return raw ? raw : fallback;
}

function readBool(name: string, fallback: boolean): boolean {
  const raw = process.env[name]?.trim().toLowerCase();
  if (!raw) return fallback;
  return raw === 'true' || raw === '1' || raw === 'yes';
}

function parseIdsList(raw: string): string | undefined {
  const trimmed = raw.trim();
  return trimmed || undefined;
}

export type ProviderName = 'mock' | 'openai' | 'gigachat';

const providerEnv = (process.env.LLM_PROVIDER ?? '').trim().toLowerCase();
const openAiKey = (process.env.LLM_API_KEY ?? '').trim();
const gigachatCred = (process.env.GIGACHAT_CRED ?? '').trim();

function resolveProvider(): ProviderName {
  if (providerEnv === 'mock' || providerEnv === 'openai' || providerEnv === 'gigachat') {
    return providerEnv;
  }
  // auto: сначала GigaChat (бесплатные токены для физлиц), затем любой OpenAI-совместимый шлюз.
  if (gigachatCred) return 'gigachat';
  if (openAiKey) return 'openai';
  return 'mock';
}

const provider = resolveProvider();
const gigachatScope = readText('GIGACHAT_SCOPE', 'GIGACHAT_API_PERS');

// Сертификат Минцифры нужен только для GigaChat.
const caCandidate = path.resolve(projectRoot, readText('GIGACHAT_CA_BUNDLE', 'certs/russian_trusted_root_ca.crt'));
const caBundlePath = fs.existsSync(caCandidate) ? caCandidate : undefined;

const requestedConcurrency = readInt('REWRITE_CONCURRENCY', 3);
// Физлицам в GigaChat доступен один поток: параллельные запросы получают 429.
const personalGigaChat = provider === 'gigachat' && gigachatScope.endsWith('_PERS');
const concurrency = personalGigaChat ? 1 : Math.min(6, requestedConcurrency);

export const config = {
  port: readInt('PORT', 8787),
  dbPath: process.env.DB_PATH
    ? path.resolve(projectRoot, process.env.DB_PATH)
    : path.join(serverRoot, 'data', 'app.db'),
  provider,
  concurrency,

  // OpenAI-совместимый шлюз
  llmBaseUrl: readText('LLM_BASE_URL', 'https://api.openai.com/v1').replace(/\/+$/, ''),
  llmApiKey: openAiKey,
  llmModel: readText('LLM_MODEL', 'gpt-4o-mini'),

  // GigaChat
  gigachatCred,
  gigachatScope,
  gigachatModel: readText('GIGACHAT_MODEL', 'GigaChat-2'),
  gigachatOauthUrl: readText('GIGACHAT_OAUTH_URL', 'https://ngw.devices.sberbank.ru:9443/api/v2/oauth'),
  gigachatApiUrl: readText('GIGACHAT_API_URL', 'https://api.giga.chat/v1').replace(/\/+$/, ''),
  gigachatUserAgent: readText('GIGACHAT_USER_AGENT', 'text-po-chelovecheski/1.0'),
  gigachatMaxTokens: readInt('GIGACHAT_MAX_TOKENS', 4096),
  caBundlePath,

  llmTimeoutMs: readInt('LLM_TIMEOUT_MS', 180_000),
  chunkWords: readInt('CHUNK_WORDS', 700),
  maxWords: readInt('MAX_WORDS', 10_000),
  maxFileBytes: readInt('MAX_FILE_MB', 10) * 1024 * 1024,
  clientDist: path.join(projectRoot, 'client', 'dist'),

  // ── Бот ВКонтакте (Long Poll API) ───────────────────────────────────────
  // Ключ доступа сообщества живёт только на сервере: в браузер и логи не попадает.
  vkGroupToken: readText('VK_GROUP_TOKEN', ''),
  vkGroupId: readInt('VK_GROUP_ID', 0),
  vkApiVersion: readText('VK_API_VERSION', '5.199'),
  // Список user id через запятую: кому разрешено читать статистику.
  // Если пусто — статистику видят только администраторы сообщества.
  vkAdminIds: parseIdsList(readText('VK_ADMIN_IDS', '')),
  vkPollWait: Math.min(readInt('VK_POLL_WAIT', 25), 90),
  vkEnabled: readBool('VK_ENABLED', true),
} as const;
