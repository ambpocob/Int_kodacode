/**
 * Дифф «исходник → результат» на уровне слов.
 *
 * Сначала выравниваем абзацы (LCS по нормализованным абзацам), затем внутри
 * каждой пары абзацев считаем словесный LCS. Такой двухуровневый подход
 * удерживает сложность приемлемой даже на текстах в 10 000 слов, где прямой
 * посимвольный/пословный LCS по всему тексту был бы неприемлемо медленным.
 */

import { normalizeWord, splitParagraphs } from './text.js';

export interface Segment {
  /** Текст сегмента. */
  t: string;
  /** true — фрагмент изменён (подсвечивается). */
  c?: true;
}

export interface DiffBlock {
  segs: Segment[];
}

export interface DiffResult {
  blocks: DiffBlock[];
  /** Сколько слов результата попало в изменённые фрагменты. */
  changedWords: number;
  totalWords: number;
}

const MAX_CELLS = 400_000;

function words(paragraph: string): string[] {
  return paragraph.match(/\S+/g) ?? [];
}

function keysOf(list: string[]): string[] {
  return list.map(normalizeWord);
}

interface Token {
  t: string;
  c: boolean;
}

/** Пословный LCS. Возвращает только «правую» сторону (результат) с флагами. */
function diffWords(source: string[], result: string[]): Token[] {
  const n = source.length;
  const m = result.length;
  if (n === 0) return result.map((t) => ({ t, c: true }));
  // Слишком длинный абзац: считаем его изменённым целиком, чтобы не вешать сервер.
  if (n * m > MAX_CELLS) return result.map((t) => ({ t, c: true }));

  const a = keysOf(source);
  const b = keysOf(result);
  const width = m + 1;
  const dp = new Int32Array((n + 1) * width);
  const at = (i: number, j: number) => i * width + j;

  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[at(i, j)] =
        a[i] === b[j] && a[i] !== ''
          ? dp[at(i + 1, j + 1)] + 1
          : Math.max(dp[at(i + 1, j)], dp[at(i, j + 1)]);
    }
  }

  const tokens: Token[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j] && a[i] !== '') {
      tokens.push({ t: result[j], c: false });
      i++;
      j++;
    } else if (dp[at(i + 1, j)] >= dp[at(i, j + 1)]) {
      i++; // слово исходника удалено — в результате его нет
    } else {
      tokens.push({ t: result[j], c: true });
      j++;
    }
  }
  while (j < m) {
    tokens.push({ t: result[j], c: true });
    j++;
  }
  return tokens;
}

function toSegments(tokens: Token[]): Segment[] {
  const segs: Segment[] = [];
  for (const token of tokens) {
    const last = segs[segs.length - 1];
    if (last && Boolean(last.c) === token.c) {
      last.t += ' ' + token.t;
    } else {
      segs.push(token.c ? { t: token.t, c: true } : { t: token.t });
    }
  }
  return segs;
}

/**
 * Подсвечивать отдельные слова некрасиво и шумно. Если между двумя изменёнными
 * фрагментами осталось 1–2 неизменных слова — втягиваем их в подсветку, чтобы
 * читались фразы, а не «пунктир».
 */
function mergeShortGaps(segs: Segment[], maxGapWords = 2): Segment[] {
  const withGaps = segs.map((seg) => ({ ...seg }));

  for (let i = 1; i < withGaps.length - 1; i++) {
    const current = withGaps[i];
    if (current.c) continue;
    const prev = withGaps[i - 1];
    const next = withGaps[i + 1];
    const gapWords = (current.t.match(/\S+/g) ?? []).length;
    if (prev.c && next.c && gapWords <= maxGapWords) {
      withGaps[i] = { t: current.t, c: true };
    }
  }

  const merged: Segment[] = [];
  for (const seg of withGaps) {
    const last = merged[merged.length - 1];
    if (last && Boolean(last.c) === Boolean(seg.c)) {
      last.t += ' ' + seg.t;
    } else {
      merged.push({ ...seg });
    }
  }
  return merged;
}

interface Pair {
  srcIdx: number;
  resIdx: number;
}

function alignParagraphs(source: string[], result: string[]): Pair[] {
  const n = source.length;
  const m = result.length;
  const a = source.map((p) => keysOf(words(p)).join(' '));
  const b = result.map((p) => keysOf(words(p)).join(' '));

  // На больших объёмах выравнивание абзацев делаем позиционным.
  if (n * m > MAX_CELLS) {
    const pairs: Pair[] = [];
    for (let i = 0; i < Math.max(n, m); i++) {
      pairs.push({ srcIdx: i < n ? i : -1, resIdx: i < m ? i : -1 });
    }
    return pairs;
  }

  const width = m + 1;
  const dp = new Int32Array((n + 1) * width);
  const at = (i: number, j: number) => i * width + j;
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[at(i, j)] =
        a[i] && a[i] === b[j] ? dp[at(i + 1, j + 1)] + 1 : Math.max(dp[at(i + 1, j)], dp[at(i, j + 1)]);
    }
  }

  const anchors: Array<[number, number]> = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] && a[i] === b[j]) {
      anchors.push([i, j]);
      i++;
      j++;
    } else if (dp[at(i + 1, j)] >= dp[at(i, j + 1)]) {
      i++;
    } else {
      j++;
    }
  }

  const pairs: Pair[] = [];
  let si = 0;
  let rj = 0;
  const flushGap = (srcEnd: number, resEnd: number) => {
    const gapSrc = srcEnd - si;
    const gapRes = resEnd - rj;
    const common = Math.min(gapSrc, gapRes);
    for (let k = 0; k < common; k++) pairs.push({ srcIdx: si + k, resIdx: rj + k });
    for (let k = common; k < gapRes; k++) pairs.push({ srcIdx: -1, resIdx: rj + k });
    // Оставшиеся абзацы исходника считаем удалёнными — в результате их нет.
  };

  for (const [ai, bj] of anchors) {
    flushGap(ai, bj);
    pairs.push({ srcIdx: ai, resIdx: bj });
    si = ai + 1;
    rj = bj + 1;
  }
  flushGap(n, m);
  return pairs;
}

export function buildDiff(source: string, result: string): DiffResult {
  const srcParagraphs = splitParagraphs(source);
  const resParagraphs = splitParagraphs(result);
  const pairs = alignParagraphs(srcParagraphs, resParagraphs);

  const blocks: DiffBlock[] = [];
  let changedWords = 0;
  let totalWords = 0;

  for (const pair of pairs) {
    if (pair.resIdx < 0) continue;
    const resultText = resParagraphs[pair.resIdx];
    const resultWords = words(resultText);
    if (!resultWords.length) continue;

    if (pair.srcIdx < 0) {
      blocks.push({ segs: [{ t: resultWords.join(' '), c: true }] });
      changedWords += resultWords.length;
      totalWords += resultWords.length;
      continue;
    }

    const tokens = diffWords(words(srcParagraphs[pair.srcIdx]), resultWords);
    const segs = mergeShortGaps(toSegments(tokens));
    blocks.push({ segs });
    changedWords += tokens.filter((token) => token.c).length;
    totalWords += resultWords.length;
  }

  return { blocks, changedWords, totalWords };
}

export function blocksToPlainText(blocks: DiffBlock[]): string {
  return blocks.map((block) => block.segs.map((seg) => seg.t).join(' ')).join('\n\n');
}
