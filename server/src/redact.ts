/**
 * Маскирование секретов в текстах ошибок и логах.
 *
 * Правило проекта: ключи и токены не попадают ни в код, ни в логи, ни в ответы API.
 * Даже если секрет случайно оказался внутри сообщения внешнего сервиса — вырезаем.
 */

const PLACEHOLDER = '[скрыто]';

export function redactSecrets(text: string, secrets: Array<string | null | undefined>): string {
  let result = text;
  for (const secret of secrets) {
    if (!secret || secret.length < 6) continue;
    result = result.split(secret).join(PLACEHOLDER);
  }
  // На случай, если сервис вернул заголовок целиком.
  result = result.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, `$1 ${PLACEHOLDER}`);
  return result;
}
