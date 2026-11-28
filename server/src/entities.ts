/**
 * Пост-проверка фактической точности (ТЗ п. 10: потеря имён, цифр и дат — не более 10%).
 * Извлекаем «хрупкие» сущности из исходника и проверяем, что они доехали до результата.
 */

export interface MissingEntity {
  kind: 'число' | 'дата' | 'цитата' | 'имя';
  value: string;
}

export interface EntityReport {
  missing: MissingEntity[];
  total: number;
  /** Доля потерянных сущностей, 0–1. */
  missingRatio: number;
}

const STOP_STARTS = new Set([
  'таким',
  'этот',
  'эта',
  'эти',
  'это',
  'однако',
  'поэтому',
  'кроме',
  'также',
  'если',
  'когда',
  'при',
  'для',
  'все',
  'всех',
  'весь',
  'в',
  'на',
  'по',
  'из',
  'от',
  'до',
  'но',
  'и',
  'а',
  'не',
  'что',
  'как',
  'так',
  'этом',
  'данный',
  'данные',
  'данная',
]);

function normalizeNumber(raw: string): string {
  return raw.replace(/\s+/g, '').replace(',', '.');
}

function collectNumbers(text: string): string[] {
  const matches = text.match(/\d+(?:[.,]\d+)?/g) ?? [];
  // Однозначные числа встречаются в любом тексте и дают только шум.
  return matches.filter((value) => value.replace(/\D/g, '').length >= 2);
}

function collectDates(text: string): string[] {
  const full = text.match(/\b\d{1,2}[.\-/]\d{1,2}[.\-/]\d{2,4}\b/g) ?? [];
  const years = text.match(/\b(?:19|20)\d{2}\s*(?:г\.|год[ауе]?|годах|годы)\b/gi) ?? [];
  return [...full, ...years];
}

function collectQuotes(text: string): string[] {
  const out: string[] = [];
  for (const match of text.matchAll(/«([^»]{3,120})»/g)) out.push(match[1]);
  for (const match of text.matchAll(/"([^"]{3,120})"/g)) out.push(match[1]);
  return out;
}

function collectNames(text: string): string[] {
  const matches = text.match(/\b[А-ЯЁ][а-яё-]+(?:\s+[А-ЯЁ][а-яё-]+){1,2}\b/g) ?? [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const name of matches) {
    const first = name.split(/\s+/)[0].toLowerCase();
    if (STOP_STARTS.has(first)) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

function normalizeForSearch(text: string): string {
  return text.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
}

export function checkEntities(source: string, result: string): EntityReport {
  const resultNormalized = normalizeForSearch(result);
  const resultNumbers = new Set(collectNumbers(result).map(normalizeNumber));

  const missing: MissingEntity[] = [];
  let total = 0;

  const pushIfMissing = (kind: MissingEntity['kind'], value: string, present: boolean) => {
    total++;
    if (!present) missing.push({ kind, value });
  };

  for (const value of new Set(collectNumbers(source))) {
    pushIfMissing('число', value, resultNumbers.has(normalizeNumber(value)));
  }
  for (const value of new Set(collectDates(source))) {
    pushIfMissing('дата', value, resultNormalized.includes(normalizeForSearch(value)));
  }
  for (const value of new Set(collectQuotes(source))) {
    pushIfMissing('цитата', value, resultNormalized.includes(normalizeForSearch(value)));
  }
  for (const value of new Set(collectNames(source))) {
    pushIfMissing('имя', value, resultNormalized.includes(normalizeForSearch(value)));
  }

  return {
    missing,
    total,
    missingRatio: total > 0 ? missing.length / total : 0,
  };
}
