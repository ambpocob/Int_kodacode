/**
 * Приблизительная оценка «уникальности» (ТЗ п. 5.3, п. 8).
 *
 * Это НЕ проверка Антиплагиат.ВУЗ и не гарантия результата. Метрика показывает,
 * какая доля шинглов результата не встречается в исходнике: чем больше
 * формулировок переписано, тем выше значение.
 */

const SHINGLE = 4;

function wordList(text: string): string[] {
  return (text.toLowerCase().replace(/ё/g, 'е').match(/[\p{L}\p{N}]+/gu) ?? []).filter(Boolean);
}

function shingleSet(text: string, size: number): Set<string> {
  const list = wordList(text);
  const set = new Set<string>();
  for (let i = 0; i + size <= list.length; i++) {
    set.add(list.slice(i, i + size).join(' '));
  }
  return set;
}

const clamp = (value: number) => Math.max(0, Math.min(100, Math.round(value)));

export interface UniquenessEstimate {
  /** Оценка уникальности результата, 0–100. */
  score: number;
  /** Доля повторяющихся фрагментов в исходнике, 0–100 (метрика «до»). */
  sourceRepetition: number;
}

export function estimateUniqueness(source: string, result: string): UniquenessEstimate {
  const resultShingles = shingleSet(result, SHINGLE);
  const sourceShingles = shingleSet(source, SHINGLE);

  let fresh = 0;
  for (const shingle of resultShingles) {
    if (!sourceShingles.has(shingle)) fresh++;
  }
  const score = resultShingles.size ? clamp((fresh / resultShingles.size) * 100) : 0;

  // «До»: внутренняя оригинальность исходника — доля неповторяющихся шинглов.
  const sourceWords = wordList(source);
  const totalSourceShingles = Math.max(0, sourceWords.length - SHINGLE + 1);
  const repetition =
    totalSourceShingles > 0
      ? clamp(100 - (shingleSet(source, SHINGLE).size / totalSourceShingles) * 100)
      : 0;

  return { score, sourceRepetition: repetition };
}
