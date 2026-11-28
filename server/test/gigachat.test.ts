import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import test from 'node:test';
import { GigaChatProvider } from '../src/rewrite/gigachat.js';
import { RewriteError } from '../src/rewrite/types.js';
import { redactSecrets } from '../src/redact.js';

const FAKE_CRED = 'ZmFrZS1jcmVkZW50aWFscy1mb3ItdGVzdHMtb25seQ==';

interface Recorded {
  path: string;
  headers: IncomingMessage['headers'];
  body: string;
}

function startServer(handler: (req: Recorded, res: ServerResponse) => void) {
  const calls: Recorded[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      const recorded: Recorded = { path: req.url ?? '', headers: req.headers, body };
      calls.push(recorded);
      handler(recorded, res);
    });
  });

  return new Promise<{ baseUrl: string; calls: Recorded[]; close: () => Promise<void> }>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('не удалось получить порт');
      resolve({
        baseUrl: `http://127.0.0.1:${address.port}`,
        calls,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

function provider(baseUrl: string) {
  return new GigaChatProvider({
    credentials: FAKE_CRED,
    scope: 'GIGACHAT_API_PERS',
    model: 'GigaChat-2',
    oauthUrl: `${baseUrl}/oauth`,
    apiUrl: `${baseUrl}/v1`,
    userAgent: 'test-app',
    timeoutMs: 5000,
    maxTokens: 512,
  });
}

test('GigaChat: токен запрашивается один раз и переиспользуется', async () => {
  let tokenRequests = 0;
  const server = await startServer((req, res) => {
    if (req.path === '/oauth') {
      tokenRequests += 1;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ access_token: 'token-abc', expires_at: Date.now() + 30 * 60_000 }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: 'Переписанный текст.' }, finish_reason: 'stop' }] }));
  });

  try {
    const giga = provider(server.baseUrl);
    await giga.rewriteChunk('Первый фрагмент текста.');
    await giga.rewriteChunk('Второй фрагмент текста.');
    assert.equal(tokenRequests, 1, 'токен должен кешироваться');
  } finally {
    await server.close();
  }
});

test('GigaChat: формат запросов соответствует документации', async () => {
  const server = await startServer((req, res) => {
    if (req.path === '/oauth') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ access_token: 'token-abc', expires_at: Date.now() + 30 * 60_000 }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: 'Готовый текст.' }, finish_reason: 'stop' }] }));
  });

  try {
    await provider(server.baseUrl).rewriteChunk('Исходный фрагмент.');

    const oauth = server.calls[0];
    assert.equal(oauth.path, '/oauth');
    assert.equal(oauth.headers.authorization, `Basic ${FAKE_CRED}`);
    assert.match(String(oauth.headers['content-type']), /x-www-form-urlencoded/);
    assert.match(oauth.body, /scope=GIGACHAT_API_PERS/);
    // RqUID обязателен и должен быть uuid4.
    assert.match(
      String(oauth.headers.rquid),
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );

    const chat = server.calls[1];
    assert.equal(chat.path, '/v1/chat/completions');
    assert.equal(chat.headers.authorization, 'Bearer token-abc');
    assert.ok(chat.headers['user-agent'], 'User-Agent обязателен для api.giga.chat');

    const payload = JSON.parse(chat.body) as {
      model: string;
      messages: Array<{ role: string; content: string }>;
    };
    assert.equal(payload.model, 'GigaChat-2');
    assert.equal(payload.messages[0].role, 'system', 'system-сообщение должно быть первым');
    assert.equal(payload.messages.filter((message) => message.role === 'system').length, 1);
    assert.equal(payload.messages[1].role, 'user');
  } finally {
    await server.close();
  }
});

test('GigaChat: истёкший токен обновляется и запрос повторяется', async () => {
  let tokenRequests = 0;
  let chatRequests = 0;
  const server = await startServer((req, res) => {
    if (req.path === '/oauth') {
      tokenRequests += 1;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({ access_token: `token-${tokenRequests}`, expires_at: Date.now() + 30 * 60_000 }),
      );
      return;
    }
    chatRequests += 1;
    if (chatRequests === 1) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 401, message: 'Unauthorized' }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: 'Повтор удался.' } }] }));
  });

  try {
    const text = await provider(server.baseUrl).rewriteChunk('Текст для повтора.');
    assert.equal(text.text, 'Повтор удался.');
    assert.equal(tokenRequests, 2, 'после 401 токен запрашивается заново');
    assert.equal(chatRequests, 2);
  } finally {
    await server.close();
  }
});

test('GigaChat: 402 не повторяется и не раскрывает ключ', async () => {
  const server = await startServer((req, res) => {
    if (req.path === '/oauth') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ access_token: 'token-abc', expires_at: Date.now() + 30 * 60_000 }));
      return;
    }
    res.writeHead(402, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 402, message: `Payment Required for ${FAKE_CRED}` }));
  });

  try {
    await assert.rejects(
      () => provider(server.baseUrl).rewriteChunk('Текст.'),
      (error: unknown) => {
        assert.ok(error instanceof RewriteError);
        assert.equal(error.retryable, false);
        assert.ok(!error.message.includes(FAKE_CRED), 'ключ не должен попадать в текст ошибки');
        assert.match(error.message, /402/);
        return true;
      },
    );
  } finally {
    await server.close();
  }
});

test('GigaChat: 429 помечается как повторяемая ошибка', async () => {
  const server = await startServer((req, res) => {
    if (req.path === '/oauth') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ access_token: 'token-abc', expires_at: Date.now() + 30 * 60_000 }));
      return;
    }
    res.writeHead(429, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 429, message: 'Too Many Requests' }));
  });

  try {
    await assert.rejects(
      () => provider(server.baseUrl).rewriteChunk('Текст.'),
      (error: unknown) => {
        assert.ok(error instanceof RewriteError);
        assert.equal(error.retryable, true);
        return true;
      },
    );
  } finally {
    await server.close();
  }
});

test('GigaChat: возвращает расход токенов из ответа модели', async () => {
  const server = await startServer((req, res) => {
    if (req.path === '/oauth') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ access_token: 'token-abc', expires_at: Date.now() + 30 * 60_000 }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        choices: [{ message: { content: 'Готовый текст.' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 },
      }),
    );
  });

  try {
    const result = await provider(server.baseUrl).rewriteChunk('Фрагмент для подсчёта.');
    assert.equal(result.text, 'Готовый текст.');
    assert.deepEqual(result.usage, { promptTokens: 120, completionTokens: 30, totalTokens: 150 });
  } finally {
    await server.close();
  }
});

test('GigaChat: отсутствие usage не ломает обработку', async () => {
  const server = await startServer((req, res) => {
    if (req.path === '/oauth') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ access_token: 'token-abc', expires_at: Date.now() + 30 * 60_000 }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: 'Текст без Usage.' } }] }));
  });

  try {
    const result = await provider(server.baseUrl).rewriteChunk('Фрагмент.');
    assert.equal(result.usage, null);
  } finally {
    await server.close();
  }
});

test('redactSecrets вырезает ключи и заголовки авторизации', () => {
  const text = `Authorization: Bearer abcdef123456789 и Basic ${FAKE_CRED}`;
  const cleaned = redactSecrets(text, [FAKE_CRED]);
  assert.ok(!cleaned.includes(FAKE_CRED));
  assert.ok(!cleaned.includes('abcdef123456789'));
  assert.match(cleaned, /\[скрыто\]/);
});
