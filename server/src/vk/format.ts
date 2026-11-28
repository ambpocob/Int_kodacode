import type { RequestEntry, RequestStats } from '../usage.js';

/** Текстовые ответы бота. Чистые функции — удобно проверять тестами. */
export type StatsPeriod = 'today' | 'week' | 'month' | 'all';

const PERIOD_LABEL: Record<StatsPeriod, string> = {
  today: 'сегодня',
  week: 'за 7 дней',
  month: 'за 30 дней',
  all: 'за всё время',
};

const STATUS_LABEL: Record<string, string> = {
  running: 'в работе',
  done: 'готово',
  error: 'ошибка',
  cancelled: 'отменён',
};

const numberFormat = new Intl.NumberFormat('ru-RU');

export function formatNumber(value: number): string {
  return numberFormat.format(Math.max(0, Math.trunc(value)));
}

/** Телефон в читаемом виде: 79991234567 → +7 999 123-45-67. */
export function displayPhone(phone: string | null, userId: string): string {
  if (phone && phone.length === 11) {
    return `+${phone[0]} ${phone.slice(1, 4)} ${phone.slice(4, 7)}-${phone.slice(7, 9)}-${phone.slice(9)}`;
  }
  if (phone) return phone;
  // Аккаунт удалён — остался только идентификатор.
  return `удалённый аккаунт ${userId.replace(/-/g, '').slice(0, 8)}`;
}

export function formatTime(iso: string | null, timeZone?: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
}

export function modelLabel(provider: string, model: string): string {
  if (provider === 'mock') return 'демо-режим';
  return model || provider;
}

export function formatStats(stats: RequestStats, period: StatsPeriod, timeZone?: string): string {
  const label = PERIOD_LABEL[period];
  if (stats.total === 0) {
    return `📊 Статистика ${label}\n\nЗапросов пока нет.`;
  }

  const lines: string[] = [];
  lines.push(`📊 Статистика ${label}`);
  lines.push('');

  const breakdown: string[] = [`готово ${formatNumber(stats.done)}`];
  if (stats.failed > 0) breakdown.push(`ошибок ${formatNumber(stats.failed)}`);
  if (stats.cancelled > 0) breakdown.push(`отменено ${formatNumber(stats.cancelled)}`);
  lines.push(`Запросов: ${formatNumber(stats.total)} (${breakdown.join(', ')})`);

  if (stats.totalTokens > 0) {
    lines.push(`Потрачено токенов: ${formatNumber(stats.totalTokens)}`);
    lines.push(
      `  вход ${formatNumber(stats.promptTokens)} · выход ${formatNumber(stats.completionTokens)}`,
    );
  } else {
    lines.push('Токены не расходовались (демо-режим или провайдер без учёта).');
  }

  lines.push(`Пользователей: ${formatNumber(stats.uniqueUsers)}`);
  lines.push(`Последний запрос: ${formatTime(stats.lastRequestAt, timeZone)}`);

  return lines.join('\n');
}

export function formatRecent(entries: RequestEntry[], timeZone?: string): string {
  if (entries.length === 0) {
    return '🕓 Запросов пока нет.';
  }

  const lines: string[] = [`🕓 Последние запросы (${formatNumber(entries.length)})`, ''];

  entries.forEach((entry, index) => {
    const parts = [
      `${index + 1}. ${formatTime(entry.createdAt, timeZone)}`,
      displayPhone(entry.phone, entry.userId),
    ];
    if (entry.clientIp) parts.push(`IP ${entry.clientIp}`);
    parts.push(`${formatNumber(entry.totalTokens)} ток.`);
    parts.push(modelLabel(entry.provider, entry.model));
    parts.push(STATUS_LABEL[entry.status] ?? entry.status);
    lines.push(parts.join(' · '));
  });

  return lines.join('\n');
}

export function helpText(): string {
  return [
    '👋 Бот статистики сервиса «Сокрытие плагиата с помощью ИИ».',
    '',
    'Показывает, кто и когда обрабатывал текст и сколько токенов это стоило.',
    '',
    'Команды:',
    '/stats — сводка за сегодня',
    '/stats week — за 7 дней',
    '/stats month — за 30 дней',
    '/stats all — за всё время',
    '/last — последние 10 запросов',
    '/last 20 — последние 20 запросов',
    '',
    'Доступ есть только у администраторов сообщества.',
  ].join('\n');
}

/** VK ограничивает сообщение 4096 символами — держим запас. */
export function clampMessage(text: string, limit = 4000): string {
  if (text.length <= limit) return text;
  return `${text.slice(0, limit - 1)}…`;
}
