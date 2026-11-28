import { useEffect, useId, useRef, useState } from 'react';
import { Eye, EyeOff, LogIn, UserPlus } from 'lucide-react';
import { api } from '../api';
import { messageOf } from '../lib/format';
import type { AuthUser } from '../types';

type Mode = 'login' | 'register';

interface AuthScreenProps {
  onAuthenticated: (user: AuthUser) => void;
  /** Причина, по которой пользователя вернули на вход (например, истекла сессия). */
  notice?: string | null;
}

/** Оставляет только цифры и приводит к формату +7 (999) 123-45-67. */
export function maskPhone(raw: string): string {
  let digits = raw.replace(/\D/g, '');

  // 8XXXXXXXXXX → 7XXXXXXXXXX, 9XXXXXXXXX → 79XXXXXXXXX
  if (digits.length === 11 && digits.startsWith('8')) digits = `7${digits.slice(1)}`;
  else if (digits.length === 10 && digits.startsWith('9')) digits = `7${digits}`;
  else if (digits.startsWith('7')) digits = digits;
  else digits = `7${digits}`;

  digits = digits.slice(0, 11);

  const rest = digits.slice(1);
  let out = '+7';
  if (rest.length > 0) out += ` (${rest.slice(0, 3)}`;
  if (rest.length >= 3) out += ')';
  if (rest.length > 3) out += ` ${rest.slice(3, 6)}`;
  if (rest.length > 6) out += `-${rest.slice(6, 8)}`;
  if (rest.length > 8) out += `-${rest.slice(8, 10)}`;
  return out;
}

/** Проверка до отправки: те же правила, что и на сервере. */
export function validateCredentials(phone: string, password: string): string | null {
  const digits = phone.replace(/\D/g, '');
  if (digits.length !== 11) return 'Введите номер телефона полностью: +7 999 123-45-67.';
  if (password.length < 6) return 'Пароль должен быть не короче 6 символов.';
  return null;
}

export function AuthScreen({ onAuthenticated, notice }: AuthScreenProps) {
  const [mode, setMode] = useState<Mode>('login');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const phoneId = useId();
  const passwordId = useId();
  const phoneRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    phoneRef.current?.focus();
  }, []);

  const switchMode = (next: Mode) => {
    setMode(next);
    setError(null);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;

    const localError = validateCredentials(phone, password);
    if (localError) {
      setError(localError);
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const result =
        mode === 'register' ? await api.register(phone, password) : await api.login(phone, password);
      onAuthenticated(result.user);
    } catch (submitError) {
      setError(messageOf(submitError));
    } finally {
      setBusy(false);
    }
  };

  const isRegister = mode === 'register';

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-head">
          <h1 className="h1">
            {isRegister ? 'Создайте аккаунт' : 'Вход в сервис'} <span aria-hidden="true">🙂</span>
          </h1>
          <p className="lead">
            {isRegister
              ? 'Номер телефона и пароль — больше ничего не нужно. Подтверждение по SMS не требуется.'
              : 'Сервис доступен только зарегистрированным пользователям.'}
          </p>
        </div>

        {notice ? <div className="auth-notice">{notice}</div> : null}

        <div className="auth-switch" role="tablist" aria-label="Вход или регистрация">
          <button
            type="button"
            role="tab"
            aria-selected={!isRegister}
            className={`auth-tab${!isRegister ? ' is-active' : ''}`}
            onClick={() => switchMode('login')}
          >
            Вход
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={isRegister}
            className={`auth-tab${isRegister ? ' is-active' : ''}`}
            onClick={() => switchMode('register')}
          >
            Регистрация
          </button>
        </div>

        <form className="auth-form" onSubmit={submit} noValidate>
          <div className="auth-field">
            <label className="auth-label" htmlFor={phoneId}>
              Номер телефона
            </label>
            <input
              ref={phoneRef}
              id={phoneId}
              className="auth-input"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="+7 999 123-45-67"
              value={phone}
              onChange={(event) => setPhone(maskPhone(event.target.value))}
              aria-invalid={error ? true : undefined}
              disabled={busy}
            />
          </div>

          <div className="auth-field">
            <label className="auth-label" htmlFor={passwordId}>
              Пароль
            </label>
            <div className="auth-password">
              <input
                id={passwordId}
                className="auth-input"
                type={showPassword ? 'text' : 'password'}
                autoComplete={isRegister ? 'new-password' : 'current-password'}
                placeholder={isRegister ? 'Не короче 6 символов' : 'Ваш пароль'}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                aria-invalid={error ? true : undefined}
                disabled={busy}
              />
              <button
                type="button"
                className="auth-eye"
                onClick={() => setShowPassword((value) => !value)}
                aria-label={showPassword ? 'Скрыть пароль' : 'Показать пароль'}
                title={showPassword ? 'Скрыть пароль' : 'Показать пароль'}
              >
                {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
              </button>
            </div>
          </div>

          {error ? (
            <p className="field-error" role="alert">
              {error}
            </p>
          ) : null}

          <button type="submit" className="btn btn-primary btn-lg auth-submit" disabled={busy}>
            {isRegister ? (
              <>
                <UserPlus size={18} aria-hidden="true" />
                {busy ? 'Создаём аккаунт…' : 'Зарегистрироваться'}
              </>
            ) : (
              <>
                <LogIn size={18} aria-hidden="true" />
                {busy ? 'Входим…' : 'Войти'}
              </>
            )}
          </button>
        </form>

        <p className="footnote auth-footnote">
          Пароль хранится только в виде необратимого хэша. Номер используется как логин и не подтверждается
          по SMS.
        </p>
      </div>
    </div>
  );
}
