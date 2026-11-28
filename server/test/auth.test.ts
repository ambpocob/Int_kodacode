import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dbPath = path.resolve(here, '..', 'data', 'test-auth.db');

process.env.DB_PATH = 'server/data/test-auth.db';
process.env.LLM_PROVIDER = 'mock';

for (const suffix of ['', '-wal', '-shm']) {
  fs.rmSync(dbPath + suffix, { force: true });
}

const {
  normalizePhone,
  validatePhone,
  validatePassword,
  formatPhone,
  registerUser,
  loginUser,
  userByToken,
  logoutSession,
  createSession,
  AuthError,
} = await import('../src/auth.js');
const { db } = await import('../src/db.js');

test.after(() => {
  try {
    db.close();
  } catch {
    /* уже закрыта */
  }
  for (const suffix of ['', '-wal', '-shm']) {
    fs.rmSync(dbPath + suffix, { force: true });
  }
});

test('normalizePhone приводит номер к 11 цифрам', () => {
  assert.equal(normalizePhone('+7 (999) 123-45-67'), '79991234567');
  assert.equal(normalizePhone('8 999 123 45 67'), '79991234567');
  assert.equal(normalizePhone('9991234567'), '79991234567');
  assert.equal(normalizePhone('7-999-123-45-67'), '79991234567');
});

test('validatePhone отсекает неверные номера', () => {
  assert.equal(validatePhone('79991234567'), null);
  assert.match(String(validatePhone('')), /Укажите/);
  assert.match(String(validatePhone('8999123456')), /11 цифр/);
  assert.match(String(validatePhone('7999123456')), /11 цифр/);
  assert.match(String(validatePhone('74991234567')), /цифра 9/);
});

test('validatePassword требует минимум 6 символов', () => {
  assert.equal(validatePassword('123456'), null);
  assert.match(String(validatePassword('12345')), /6 символов/);
  assert.match(String(validatePassword('')), /Придумайте/);
});

test('formatPhone печатает номер в читаемом виде', () => {
  assert.equal(formatPhone('79991234567'), '+7 999 123-45-67');
  assert.equal(formatPhone('123'), '123');
});

test('регистрация создаёт пользователя и сессию', () => {
  const { user, token } = registerUser('+7 999 123-45-67', 'secret123');

  assert.equal(user.phone, '79991234567');
  assert.ok(user.id);
  assert.ok(token.length > 20);

  const restored = userByToken(token);
  assert.equal(restored?.id, user.id);
  assert.equal(restored?.phone, '79991234567');
});

test('пароль не хранится в открытом виде', () => {
  registerUser('+7 999 000-00-01', 'plaintext-password');
  const row = db
    .prepare('SELECT password_hash FROM users WHERE phone = ?')
    .get('79990000001') as unknown as { password_hash: string } | undefined;

  assert.ok(row);
  assert.ok(!row.password_hash.includes('plaintext-password'));
  assert.match(row.password_hash, /^scrypt\$/);
});

test('повторная регистрация того же номера отклоняется', () => {
  assert.throws(
    () => registerUser('79991234567', 'another123'),
    (error: unknown) => {
      assert.ok(error instanceof AuthError);
      assert.equal(error.status, 409);
      return true;
    },
  );
});

test('регистрация с неверным номером или коротким паролем отклоняется', () => {
  assert.throws(() => registerUser('12345', 'secret123'), /11 цифр/);
  assert.throws(() => registerUser('+7 999 111-22-33', '123'), /6 символов/);
});

test('вход работает по любому формату номера', () => {
  registerUser('+7 999 111-22-33', 'secret123');

  const viaPlus = loginUser('+7 (999) 111-22-33', 'secret123');
  assert.equal(viaPlus.user.phone, '79991112233');

  const viaEight = loginUser('8 999 111 22 33', 'secret123');
  assert.equal(viaEight.user.id, viaPlus.user.id);
});

test('неверный пароль и несуществующий номер дают одинаковый ответ', () => {
  registerUser('+7 999 222-33-44', 'secret123');

  let wrongPassword = '';
  let unknownUser = '';

  assert.throws(
    () => loginUser('79992223344', 'wrong-pass'),
    (error: unknown) => {
      assert.ok(error instanceof AuthError);
      assert.equal(error.status, 401);
      wrongPassword = error.message;
      return true;
    },
  );

  assert.throws(
    () => loginUser('79990009999', 'wrong-pass'),
    (error: unknown) => {
      assert.ok(error instanceof AuthError);
      assert.equal(error.status, 401);
      unknownUser = error.message;
      return true;
    },
  );

  assert.equal(wrongPassword, unknownUser, 'сообщения не должны различаться');
});

test('logout делает токен недействительным', () => {
  const { user, token } = registerUser('+7 999 333-44-55', 'secret123');
  assert.ok(userByToken(token));

  logoutSession(token);
  assert.equal(userByToken(token), null);
  assert.ok(user.id);
});

test('просроченная сессия не проходит', () => {
  const { user } = registerUser('+7 999 444-55-66', 'secret123');
  const token = createSession(user.id);

  db.prepare('UPDATE auth_sessions SET expires_at = ? WHERE token_hash IS NOT NULL').run(
    new Date(Date.now() - 1000).toISOString(),
  );

  assert.equal(userByToken(token), null);
});

test('пустой токен не даёт пользователя', () => {
  assert.equal(userByToken(''), null);
  assert.equal(userByToken('nonexistent-token'), null);
});
