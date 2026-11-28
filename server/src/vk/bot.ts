import { randomInt } from 'node:crypto';
import type { VkApiLike } from './api.js';
import { helpText, formatStats, formatRecent, clampMessage, type StatsPeriod } from './format.js';
import type { RequestEntry, RequestStats } from '../usage.js';

/** Интерфейс, который бот получает извне для обработки команд. */
export interface VkBotDeps {
  api: VkApiLike;
  getStats: (since: string) => RequestStats;
  listRecent: (limit: number) => RequestEntry[];
  /** Разрешённые user id из VK_ADMIN_IDS (если задан). */
  adminIds: Set<string>;
  groupId: number;
}

export interface VkBotUpdate {
  type?: string;
  object?: unknown;
}

const COMMAND_PREFIXES = [
  '/stats',
  '/статистика',
  '/last',
  '/последние',
  '/help',
  '/помощь',
  '/start',
  '/начать',
  'статистика',
  'последние',
  'помощь',
];

function isBotCommand(text: string): boolean {
  const t = text.toLowerCase().trim();
  return COMMAND_PREFIXES.some((prefix) => t === prefix || t.startsWith(`${prefix} `));
}

function parsePeriod(raw: string): StatsPeriod | null {
  const t = raw.toLowerCase().trim();
  if (t === 'week' || t === 'неделя') return 'week';
  if (t === 'month' || t === 'месяц') return 'month';
  if (t === 'all' || t === 'всё' || t === 'все') return 'all';
  if (t === 'today' || t === 'day' || t === 'день') return 'today';
  return null;
}

/** Начало текущих суток в ISO (локальная TZ сервера). */
function startOfDay(): string {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  return date.toISOString();
}

function daysAgo(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return date.toISOString();
}

function sinceFor(period: StatsPeriod): string {
  if (period === 'all') return '1970-01-01T00:00:00.000Z';
  if (period === 'week') return daysAgo(7);
  if (period === 'month') return daysAgo(30);
  return startOfDay();
}

/** random_id должен быть уникальным в пределах сообщества. */
function randomVkId(): number {
  return randomInt(1, 2_147_483_647);
}

/**
 * Бот ВКонтакте со статистикой запросов.
 *
 * Отвечает только администраторам сообщества (VK_ADMIN_IDS или админы группы).
 * В сообщениях нет ни ключей, ни токенов, ни текстов пользователей.
 */
export class VkBot {
  private adminCache: Set<string> | null = null;
  private adminCacheAt = 0;
  private readonly adminCacheTtlMs = 5 * 60 * 1000;

  constructor(private readonly deps: VkBotDeps) {}

  /** Обрабатывает обновление Long Poll. Возвращает true, если ответ отправлен. */
  async handleUpdate(update: VkBotUpdate): Promise<boolean> {
    if (update.type !== 'message_new') return false;

    const object = update.object as { message?: Record<string, unknown> } | undefined;
    const message = object?.message;
    if (!message) return false;

    const fromId = Number(message.from_id ?? 0);
    // from_id <= 0 — сообщение от сообщества или в чате; такие не обрабатываем.
    if (!Number.isInteger(fromId) || fromId <= 0) return false;

    const text = String(message.text ?? '').trim();
    if (!text || !isBotCommand(text)) return false;

    if (!(await this.isAdmin(fromId))) {
      await this.reply(fromId, 'Команда доступна только администраторам сообщества.');
      return true;
    }

    await this.handleCommand(fromId, text);
    return true;
  }

  private async isAdmin(userId: number): Promise<boolean> {
    const id = String(userId);
    if (this.deps.adminIds.has(id)) return true;

    if (this.adminCache && Date.now() - this.adminCacheAt < this.adminCacheTtlMs) {
      return this.adminCache.has(id);
    }

    try {
      const data = await this.deps.api.call<{ items?: Array<{ id: number }> }>('groups.getMembers', {
        group_id: this.deps.groupId,
        filter: 'admins',
      });
      this.adminCache = new Set((data?.items ?? []).map((item) => String(item.id)));
      this.adminCacheAt = Date.now();
      return this.adminCache.has(id);
    } catch {
      // Нет списка админов — остаются только явные VK_ADMIN_IDS.
      return false;
    }
  }

  private async handleCommand(peerId: number, text: string): Promise<void> {
    const t = text.toLowerCase().trim();

    if (/^\/?(help|помощь|start|начать)$/.test(t)) {
      await this.reply(peerId, helpText());
      return;
    }

    const statsMatch = t.match(/^\/?(?:stats|статистика)(?:\s+(.+))?$/);
    if (statsMatch) {
      const requested = statsMatch[1]?.trim();
      const period = requested ? parsePeriod(requested) : 'today';
      if (!period) {
        await this.reply(peerId, 'Не понял период. Доступно: /stats, /stats week, /stats month, /stats all.');
        return;
      }
      await this.reply(peerId, formatStats(this.deps.getStats(sinceFor(period)), period));
      return;
    }

    const lastMatch = t.match(/^\/?(?:last|последние)(?:\s+(\d+))?$/);
    if (lastMatch) {
      const limit = Math.min(Math.max(Number.parseInt(lastMatch[1] ?? '10', 10) || 10, 1), 50);
      await this.reply(peerId, clampMessage(formatRecent(this.deps.listRecent(limit))));
      return;
    }

    await this.reply(peerId, helpText());
  }

  private async reply(fromId: number, text: string): Promise<void> {
    await this.deps.api.call('messages.send', {
      peer_id: fromId,
      message: clampMessage(text),
      random_id: randomVkId(),
    });
  }
}
