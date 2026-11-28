import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import test from 'node:test';
import { VkApi, VkApiError, VkLongPoll, type VkApiLike } from '../src/vk/api.js';
import { VkBot } from '../src/vk/bot.js';
import { formatRecent, formatStats, helpText, displayPhone, clampMessage } from '../src/vk/format.js';
import { normalizeUsage } from '../src/rewrite/types.js';
import type { RequestEntry, RequestStats } from '../src/usage.js';

const FAKE_TOKEN = 'vk1.a.FAKE_GROUP_TOKEN_FOR_TESTS_ONLY';

interface Recorded {
  method: string;
  url: string;
  headers: IncomingMessage['headers'];
  body: string;
}

function startServer(handler: (req: Recorded, res: ServerResponse) => void) {
  const calls: Recorded[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      const recorded: Recorded = {
        method: req.method ?? '',
        url: req.url ?? '',
        headers: req.headers,
        body,
      };
      calls.push(recorded);
      handler(recorded, res);
    });
  });

  return new Promise<{ baseUrl: string; calls: Recorded[]; close: () => Promise<void> }>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('не удалось получить порт');
      resolve({
        baseUrl: `http://127.0.0.1:${address.port}/method`,
        calls,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

// ── VK API ────────────────────────────────────────────────────────────────

test('VK API: токен уходит в теле POST, а не в URL', async () => {
  const server = await startServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ response: { ok: true } }));
  });

  try {
    const api = new VkApi({ token: FAKE_TOKEN, apiVersion: '5.199', baseUrl: server.baseUrl });
    const result = await api.call<{ ok: boolean }>('messages.send', { peer_id: 1, message: 'привет' });

    assert.equal(result.ok, true);
    const call = server.calls[0];
    assert.equal(call.method, 'POST');
    assert.equal(call.url, '/method/messages.send');
    assert.ok(!call.url.includes(FAKE_TOKEN), 'токен не должен быть в URL');

    const body = new URLSearchParams(call.body);
    assert.equal(body.get('access_token'), FAKE_TOKEN);
    assert.equal(body.get('v'), '5.199');
    assert.equal(body.get('peer_id'), '1');
    assert.equal(body.get('message'), 'привет');
  } finally {
    await server.close();
  }
});

test('VK API: ошибка не раскрывает токен', async () => {
  const server = await startServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        error: { error_code: 5, error_msg: `User authorization failed: invalid access_token (${FAKE_TOKEN})` },
      }),
    );
  });

  try {
    const api = new VkApi({ token: FAKE_TOKEN, apiVersion: '5.199', baseUrl: server.baseUrl });
    await assert.rejects(
      () => api.call('groups.getLongPollServer', { group_id: 1 }),
      (error: unknown) => {
        assert.ok(error instanceof VkApiError);
        assert.equal(error.code, 5);
        assert.ok(!error.message.includes(FAKE_TOKEN), 'токен не должен попадать в текст ошибки');
        assert.match(error.message, /\[скрыто\]/);
        return true;
      },
    );
  } finally {
    await server.close();
  }
});

// ── Бот ───────────────────────────────────────────────────────────────────

class FakeApi implements VkApiLike {
  readonly calls: Array<{ method: string; params: Record<string, string | number> }> = [];

  constructor(private readonly admins: number[] = []) {}

  async call<T>(method: string, params: Record<string, string | number> = {}): Promise<T> {
    this.calls.push({ method, params });
    if (method === 'groups.getMembers') {
      return { items: this.admins.map((id) => ({ id })) } as T;
    }
    return {} as T;
  }

  lastMessage(): string {
    const sent = [...this.calls].reverse().find((call) => call.method === 'messages.send');
    return String(sent?.params.message ?? '');
  }
}

const EMPTY_STATS: RequestStats = {
  total: 0,
  done: 0,
  failed: 0,
  cancelled: 0,
  promptTokens: 0,
  completionTokens: 0,
  totalTokens: 0,
  uniqueUsers: 0,
  lastRequestAt: null,
};

const FULL_STATS: RequestStats = {
  total: 12,
  done: 11,
  failed: 1,
  cancelled: 0,
  promptTokens: 31_100,
  completionTokens: 17_220,
  totalTokens: 48_320,
  uniqueUsers: 7,
  lastRequestAt: '2026-11-26T18:14:00.000Z',
};

const ENTRY: RequestEntry = {
  id: 'req-1',
  userId: '3f8a2c1d-0000-4000-8000-000000000000',
  phone: '79991234567',
  clientIp: '5.18.44.201',
  provider: 'gigachat',
  model: 'GigaChat-2',
  status: 'done',
  wordCount: 300,
  totalTokens: 3120,
  createdAt: '2026-11-26T18:14:00.000Z',
};

function bot(api: FakeApi, adminIds: string[] = []) {
  return new VkBot({
    api,
    getStats: () => FULL_STATS,
    listRecent: () => [ENTRY],
    adminIds: new Set(adminIds),
    groupId: 123456,
  });
}

function messageUpdate(fromId: number, text: string) {
  return { type: 'message_new', object: { message: { from_id: fromId, peer_id: fromId, text } } };
}

test('бот: /stats отвечает администратору сводкой', async () => {
  const api = new FakeApi([7]);
  const handled = await bot(api).handleUpdate(messageUpdate(7, '/stats'));

  assert.equal(handled, true);
  const sent = api.lastMessage();
  assert.match(sent, /Статистика/);
  assert.match(sent, /48\s320/, 'должны быть токены за период');
  assert.match(sent, /7/);
});

test('бот: /stats от постороннего не раскрывает данные', async () => {
  const api = new FakeApi([7]);
  await bot(api).handleUpdate(messageUpdate(99, '/stats'));

  const sent = api.lastMessage();
  assert.doesNotMatch(sent, /48\s320/);
  assert.match(sent, /администратор/i);
});

test('бот: VK_ADMIN_IDS даёт доступ без запроса списка админов', async () => {
  const api = new FakeApi([]);
  await bot(api, ['42']).handleUpdate(messageUpdate(42, '/stats week'));

  assert.ok(!api.calls.some((call) => call.method === 'groups.getMembers'));
  assert.match(api.lastMessage(), /Статистика/);
});

test('бот: /last возвращает список запросов', async () => {
  const api = new FakeApi([7]);
  await bot(api).handleUpdate(messageUpdate(7, '/last 5'));

  const sent = api.lastMessage();
  assert.match(sent, /Последние запросы/);
  assert.match(sent, /\+7 999 123-45-67/);
  assert.match(sent, /5\.18\.44\.201/);
  assert.match(sent, /3\s120/);
});

test('бот: /help возвращает справку', async () => {
  const api = new FakeApi([7]);
  await bot(api).handleUpdate(messageUpdate(7, '/help'));
  assert.match(api.lastMessage(), /Команды:/);
});

test('бот: игнорирует обычные сообщения и исходящие', async () => {
  const api = new FakeApi([7]);
  assert.equal(await bot(api).handleUpdate(messageUpdate(7, 'привет')), false);
  assert.equal(await bot(api).handleUpdate({ type: 'message_reply', object: {} }), false);
  assert.equal(api.calls.length, 0);
});

test('бот: неверный период подсказывает доступные варианты', async () => {
  const api = new FakeApi([7]);
  await bot(api).handleUpdate(messageUpdate(7, '/stats год'));
  assert.match(api.lastMessage(), /Доступно/);
});

// ── Форматирование ────────────────────────────────────────────────────────

test('formatStats: пустой период говорит об отсутствии запросов', () => {
  const text = formatStats(EMPTY_STATS, 'today');
  assert.match(text, /Запросов пока нет/);
});

test('formatStats: сводка содержит разбивку и время', () => {
  const text = formatStats(FULL_STATS, 'week', 'UTC');
  assert.match(text, /за 7 дней/);
  assert.match(text, /вход 31\s100/);
  assert.match(text, /выход 17\s220/);
  assert.match(text, /26\.11/);
});

test('formatRecent: пустой список и строки запросов', () => {
  assert.match(formatRecent([]), /Запросов пока нет/);
  const text = formatRecent([ENTRY], 'UTC');
  assert.match(text, /готово/);
  assert.match(text, /GigaChat-2/);
});

test('displayPhone печатает телефон, clampMessage ограничивает длину', () => {
  assert.equal(displayPhone('79991234567', 'any-id'), '+7 999 123-45-67');
  assert.match(displayPhone(null, '3f8a2c1d-0000-4000-8000-000000000000'), /удалённый аккаунт 3f8a2c1d/);
  const long = 'я'.repeat(5000);
  assert.ok(clampMessage(long, 100).length <= 100);
});

test('helpText перечисляет команды', () => {
  assert.match(helpText(), /\/stats/);
  assert.match(helpText(), /\/last/);
});

// ── Long Poll ─────────────────────────────────────────────────────────────

test('Long Poll: failed=2 приводит к получению нового ключа', async () => {
  let tokenCalls = 0;
  const received: Array<{ type?: string }> = [];

  const server = await startServer((req, res) => {
    if (!req.url.startsWith('/longpoll')) {
      res.writeHead(404);
      res.end();
      return;
    }
    const query = new URLSearchParams(req.url.split('?')[1] ?? '');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (query.get('key') === 'k1') {
      res.end(JSON.stringify({ failed: 2 }));
      return;
    }
    res.end(
      JSON.stringify({
        ts: '11',
        updates: [{ type: 'message_new', object: { message: { from_id: 7, text: '/stats' } } }],
      }),
    );
  });

  try {
    const base = server.baseUrl.replace(/\/method$/, '');
    const api: VkApiLike = {
      async call<T>(method: string): Promise<T> {
        assert.equal(method, 'groups.getLongPollServer');
        tokenCalls += 1;
        return { server: `${base}/longpoll`, key: `k${tokenCalls}`, ts: '10' } as T;
      },
    };

    const poll = new VkLongPoll(api, 123456, {
      wait: 1,
      retryDelayMs: 10,
      onUpdate: (update) => {
        received.push(update);
        // Останавливаем без await: иначе цикл будет ждать сам себя.
        void poll.stop();
      },
    });
    poll.start();
    await new Promise((resolve) => setTimeout(resolve, 400));

    assert.equal(received.length, 1, 'обновление должно быть получено');
    assert.equal(received[0].type, 'message_new');
    assert.equal(tokenCalls, 2, 'после failed=2 ключ запрашивается заново');
    await poll.stop();
  } finally {
    await server.close();
  }
});

// ── usage из ответа модели ────────────────────────────────────────────────

test('normalizeUsage понимает разные варианты полей', () => {
  assert.deepEqual(normalizeUsage({ prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }), {
    promptTokens: 10,
    completionTokens: 5,
    totalTokens: 15,
  });
  // Если total не пришёл — считаем сумму.
  assert.deepEqual(normalizeUsage({ prompt_tokens: 10, completion_tokens: 5 }), {
    promptTokens: 10,
    completionTokens: 5,
    totalTokens: 15,
  });
  // Варианты OpenAI-совместимых шлюзов.
  assert.deepEqual(normalizeUsage({ input_tokens: 7, output_tokens: 3 }), {
    promptTokens: 7,
    completionTokens: 3,
    totalTokens: 10,
  });
  assert.equal(normalizeUsage(null), null);
  assert.equal(normalizeUsage({}), null);
  assert.equal(normalizeUsage({ total_tokens: 0 }), null);
});
