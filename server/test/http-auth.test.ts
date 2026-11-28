import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dbPath = path.resolve(here, '..', 'data', 'test-http.db');

process.env.DB_PATH = 'server/data/test-http.db';
process.env.LLM_PROVIDER = 'mock';

for (const suffix of ['', '-wal', '-shm']) {
  fs.rmSync(dbPath + suffix, { force: true });
}

const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db.js');

const server = createApp().listen(0, '127.0.0.1');
await new Promise<void>((resolve) => server.once('listening', () => resolve()));

const address = server.address();
if (!address || typeof address === 'string') throw new Error('не удалось получить порт');
const baseUrl = `http://127.0.0.1:${address.port}`;

test.after(() => {
  server.close();
  try {
    db.close();
  } catch {
    /* уже закрыта */
  }
  for (const suffix of ['', '-wal', '-shm']) {
    fs.rmSync(dbPath + suffix, { force: true });
  }
});

function post(url: string, body: unknown, cookie?: string) {
  return fetch(`${baseUrl}${url}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });
}

function get(url: string, cookie?: string) {
  return fetch(`${baseUrl}${url}`, { headers: cookie ? { cookie } : {} });
}

function cookieFrom(response: Response): string {
  const raw = response.headers.getSetCookie?.() ?? [];
  const auth = raw.find((value) => value.startsWith('auth='));
  assert.ok(auth, 'сервер должен выдать cookie сессии');
  return auth.split(';')[0];
}

test('без входа прикладные маршруты закрыты', async () => {
  for (const url of ['/api/health', '/api/documents']) {
    const response = await get(url);
    assert.equal(response.status, 401, `${url} должен требовать вход`);
    const payload = (await response.json()) as { message?: string };
    assert.match(String(payload.message), /войти/i);
  }
});

test('без входа нельзя запустить обработку текста', async () => {
  const response = await post('/api/rewrite', {
    text: 'Данный метод является основным способом анализа данных. Исследование позволяет выявить тенденции.',
  });
  assert.equal(response.status, 401);
});

test('регистрация выдаёт cookie и открывает доступ', async () => {
  const response = await post('/api/auth/register', {
    phone: '+7 999 555-66-77',
    password: 'secret123',
  });

  assert.equal(response.status, 201);
  const payload = (await response.json()) as { user: { phone: string; phoneFormatted: string } };
  assert.equal(payload.user.phone, '79995556677');
  assert.equal(payload.user.phoneFormatted, '+7 999 555-66-77');
  assert.ok(!JSON.stringify(payload).includes('password'));

  const cookie = cookieFrom(response);

  const me = await get('/api/auth/me', cookie);
  assert.equal(me.status, 200);

  const health = await get('/api/health', cookie);
  assert.equal(health.status, 200);

  const documents = await get('/api/documents', cookie);
  assert.equal(documents.status, 200);
  const list = (await documents.json()) as { documents: unknown[] };
  assert.deepEqual(list.documents, []);
});

test('повторная регистрация возвращает 409', async () => {
  const response = await post('/api/auth/register', {
    phone: '79995556677',
    password: 'secret123',
  });
  assert.equal(response.status, 409);
});

test('регистрация с коротким паролем возвращает 400', async () => {
  const response = await post('/api/auth/register', {
    phone: '+7 999 777-88-99',
    password: '123',
  });
  assert.equal(response.status, 400);
});

test('вход с неверным паролем возвращает 401 без раскрытия причины', async () => {
  const response = await post('/api/auth/login', {
    phone: '79995556677',
    password: 'wrong-password',
  });
  assert.equal(response.status, 401);
  const payload = (await response.json()) as { message?: string };
  assert.match(String(payload.message), /Неверный номер или пароль/);
});

test('вход по номеру в другом формате работает', async () => {
  const response = await post('/api/auth/login', {
    phone: '8 (999) 555-66-77',
    password: 'secret123',
  });
  assert.equal(response.status, 200);
  assert.ok(cookieFrom(response));
});

test('выход закрывает доступ', async () => {
  const login = await post('/api/auth/login', {
    phone: '79995556677',
    password: 'secret123',
  });
  const cookie = cookieFrom(login);

  const logout = await post('/api/auth/logout', {}, cookie);
  assert.equal(logout.status, 200);

  const me = await get('/api/auth/me', cookie);
  assert.equal(me.status, 401);
});

test('поддельная cookie не даёт доступа', async () => {
  const response = await get('/api/documents', 'auth=fake-token-value');
  assert.equal(response.status, 401);
});
