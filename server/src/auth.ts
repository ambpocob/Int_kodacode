import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { db, ensureSession } from './db.js';

/**
 * Упрощённая регистрация: номер телефона и пароль.
 *
 * Подтверждения по SMS нет — телефон нужен как логин. Пароли хранятся только
 * как scrypt-хэш с индивидуальной солью, а в базе сессий лежит SHA-256 от
 * токена, поэтому утечка файла БД не даёт готовых cookie.
 */

/** Время жизни сессии входа: 30 дней. */
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const SCRYPT_KEYLEN = 64;
// N=16384, r=8, p=1 — стандартные параметры scrypt, ~16 МБ памяти на проверку.
const SCRYPT_OPTIONS = { N: 16_384, r: 8, p: 1 } as const;

const PASSWORD_MIN = 6;
const PASSWORD_MAX = 200;

export interface User {
  id: string;
  phone: string;
  createdAt: string;
}

interface UserRow {
  id: string;
  phone: string;
  password_hash: string;
  created_at: string;
}

export class AuthError extends Error {
  constructor(
    message: string,
    readonly status: number = 400,
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

/**
 * Приводит номер к виду «только цифры»: +7 (999) 123-45-67 → 79991234567.
 * 8 999 123-45-67 → 79991234567.
 */
export function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('8')) return `7${digits.slice(1)}`;
  if (digits.length === 10 && digits.startsWith('9')) return `7${digits}`;
  return digits;
}

/** Российский номер: 11 цифр, начинается с 7, затем 9. */
export function validatePhone(phone: string): string | null {
  if (!phone) return 'Укажите номер телефона.';
  if (phone.length !== 11 || !phone.startsWith('7')) {
    return 'Проверьте номер: нужен российский номер из 11 цифр, например +7 999 123-45-67.';
  }
  if (phone[1] !== '9') return 'Проверьте номер: после +7 должна идти цифра 9.';
  return null;
}

/** Возвращает текст ошибки или null, если пароль подходит. */
export function validatePassword(password: string): string | null {
  if (!password) return 'Придумайте пароль.';
  if (password.length < PASSWORD_MIN) return `Пароль должен быть не короче ${PASSWORD_MIN} символов.`;
  if (password.length > PASSWORD_MAX) return `Пароль должен быть не длиннее ${PASSWORD_MAX} символов.`;
  if (!password.trim()) return 'Пароль не может состоять из пробелов.';
  return null;
}

/** Красивый вид для интерфейса: 79991234567 → +7 999 123-45-67. */
export function formatPhone(phone: string): string {
  if (phone.length !== 11) return phone;
  return `+${phone[0]} ${phone.slice(1, 4)} ${phone.slice(4, 7)}-${phone.slice(7, 9)}-${phone.slice(9)}`;
}

function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, SCRYPT_KEYLEN, SCRYPT_OPTIONS);
  return `scrypt$${salt.toString('base64url')}$${hash.toString('base64url')}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [scheme, saltPart, hashPart] = stored.split('$');
  if (scheme !== 'scrypt' || !saltPart || !hashPart) return false;

  let expected: Buffer;
  try {
    expected = Buffer.from(hashPart, 'base64url');
  } catch {
    return false;
  }
  if (expected.length !== SCRYPT_KEYLEN) return false;

  const actual = scryptSync(password, Buffer.from(saltPart, 'base64url'), SCRYPT_KEYLEN, SCRYPT_OPTIONS);
  return timingSafeEqual(actual, expected);
}

/** В базе храним только хэш токена. */
function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function toUser(row: UserRow): User {
  return { id: row.id, phone: row.phone, createdAt: row.created_at };
}

export interface AuthResult {
  user: User;
  token: string;
}

export function registerUser(rawPhone: string, password: string): AuthResult {
  const phone = normalizePhone(rawPhone);
  const phoneError = validatePhone(phone);
  if (phoneError) throw new AuthError(phoneError, 400);

  const passwordError = validatePassword(password);
  if (passwordError) throw new AuthError(passwordError, 400);

  const existing = db.prepare('SELECT 1 AS ok FROM users WHERE phone = ?').get(phone);
  if (existing) throw new AuthError('Аккаунт с таким номером уже существует. Войдите.', 409);

  const user: User = {
    id: randomUUID(),
    phone,
    createdAt: new Date().toISOString(),
  };

  db.prepare('INSERT INTO users (id, phone, password_hash, created_at) VALUES (?, ?, ?, ?)').run(
    user.id,
    user.phone,
    hashPassword(password),
    user.createdAt,
  );

  // Документы ссылаются на sessions(id), поэтому регистрируем владельца и там.
  ensureSession(user.id);

  return { user, token: createSession(user.id) };
}

export function loginUser(rawPhone: string, password: string): AuthResult {
  const phone = normalizePhone(rawPhone);
  const row = db.prepare('SELECT * FROM users WHERE phone = ?').get(phone) as unknown as UserRow | undefined;

  // Одинаковый ответ для «нет такого номера» и «неверный пароль»:
  // иначе можно перебором узнать, какие номера зарегистрированы.
  const invalid = new AuthError('Неверный номер или пароль.', 401);
  if (!row) {
    // Всё равно считаем хэш, чтобы время ответа не выдавало отсутствие номера.
    hashPassword(password);
    throw invalid;
  }
  if (!verifyPassword(password, row.password_hash)) throw invalid;

  return { user: toUser(row), token: createSession(row.id) };
}

export function createSession(userId: string): string {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  db.prepare(
    'INSERT INTO auth_sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
  ).run(
    hashToken(token),
    userId,
    new Date(now).toISOString(),
    new Date(now + SESSION_TTL_MS).toISOString(),
  );
  return token;
}

export function userByToken(token: string): User | null {
  if (!token) return null;
  const row = db
    .prepare(
      `SELECT u.* FROM auth_sessions s
         JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ? AND s.expires_at > ?`,
    )
    .get(hashToken(token), new Date().toISOString()) as unknown as UserRow | undefined;
  return row ? toUser(row) : null;
}

export function logoutSession(token: string): void {
  if (!token) return;
  db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').run(hashToken(token));
}

/** Чистка просроченных сессий: вызывается при старте. */
export function purgeExpiredSessions(): number {
  const result = db
    .prepare('DELETE FROM auth_sessions WHERE expires_at <= ?')
    .run(new Date().toISOString());
  return Number(result.changes ?? 0);
}

export const sessionCookie = {
  name: 'auth',
  maxAgeMs: SESSION_TTL_MS,
} as const;
