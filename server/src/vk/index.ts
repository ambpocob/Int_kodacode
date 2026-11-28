import { VkApi, VkLongPoll, type VkApiLike } from './api.js';
import { VkBot } from './bot.js';
import { getStats, listRecentRequests } from '../usage.js';
import type { config as ConfigType } from '../config.js';

type Config = typeof ConfigType;

let vkBot: VkBot | null = null;
let vkLongPoll: VkLongPoll | null = null;

/**
 * Запускает бота ВКонтакте со статистикой запросов.
 *
 * Если VK_GROUP_TOKEN и VK_GROUP_ID не заданы — молча возвращает noop.
 * В сообщениях бота нет ни ключей, ни токенов, ни текстов пользователей.
 */
export function startVkBot(config: Config): void {
  if (!config.vkEnabled) return;
  if (!config.vkGroupToken || !config.vkGroupId) return;

  const adminIds = new Set<string>();
  if (config.vkAdminIds) {
    for (const id of config.vkAdminIds.split(',')) {
      const trimmed = id.trim();
      if (trimmed) adminIds.add(trimmed);
    }
  }

  const api: VkApiLike = new VkApi({
    token: config.vkGroupToken,
    apiVersion: config.vkApiVersion,
  });

  vkBot = new VkBot({
    api,
    getStats: (since) => getStats(since),
    listRecent: (limit) => listRecentRequests(limit),
    adminIds,
    groupId: config.vkGroupId,
  });

  vkLongPoll = new VkLongPoll(api, config.vkGroupId, {
    wait: config.vkPollWait,
    onUpdate: (update) => {
      if (vkBot) {
        void vkBot.handleUpdate(update).catch((error) => {
          console.error('[vk] ошибка обработки обновления:', error instanceof Error ? error.message : error);
        });
      }
    },
    onError: (error) => {
      console.error('[vk] ошибка Long Poll:', error instanceof Error ? error.message : error);
    },
  });

  vkLongPoll.start();
}

/** Останавливает бота и Long Poll цикл. */
export async function stopVkBot(): Promise<void> {
  if (vkLongPoll) {
    await vkLongPoll.stop();
    vkLongPoll = null;
  }
}

/**
 * Информация для лога при старте. Возвращает строку, если бот включён.
 * Не содержит токенов и ключей.
 */
export function describeVk(config: Config): string | null {
  if (!config.vkEnabled) return null;
  if (!config.vkGroupToken || !config.vkGroupId) return null;
  return `Бот ВК: включён (сообщество ${config.vkGroupId})`;
}
