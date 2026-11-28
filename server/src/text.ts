/** Работа с текстом: нормализация, подсчёт слов, разбиение на абзацы и фрагменты. */

export function countWords(text: string): number {
  const matches = text.match(/[\p{L}\p{N}]+(?:[-’'][\p{L}\p{N}]+)*/gu);
  return matches ? matches.length : 0;
}

export function normalizeWord(word: string): string {
  return word
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

/**
 * Абзацы. Жёсткий разрыв — пустая строка. Одиночные переводы строк считаем
 * мягкими: склеиваем, если предыдущая строка не закончена и не похожа на заголовок.
 */
export function splitParagraphs(text: string): string[] {
  const normalized = text.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ');
  const blocks = normalized.split(/\n\s*\n/);
  const out: string[] = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((line) => line.replace(/[ \t]+/g, ' ').trim())
      .filter(Boolean);
    if (!lines.length) continue;

    let buffer = '';
    for (const line of lines) {
      if (!buffer) {
        buffer = line;
        continue;
      }
      const prevClosed = /[.!?…:;»"”)]$/.test(buffer);
      const nextLower = /^[а-яёa-z(«"„\d]/.test(line);
      if (!prevClosed && (nextLower || buffer.length > 60)) {
        buffer += ' ' + line;
      } else {
        out.push(buffer);
        buffer = line;
      }
    }
    if (buffer) out.push(buffer);
  }

  return out;
}

function splitSentences(paragraph: string): string[] {
  const matches = paragraph.match(/[^.!?…]+[.!?…]+[»"”)]*\s*|[^.!?…]+$/g);
  return matches ? matches.map((s) => s.trim()).filter(Boolean) : [paragraph];
}

/**
 * Режет текст на фрагменты примерно по `maxWords` слов, не разрывая абзацы
 * (слишком длинные абзацы режутся по предложениям).
 */
export function chunkText(text: string, maxWords: number): string[] {
  const paragraphs = splitParagraphs(text);
  const pieces: string[] = [];

  for (const paragraph of paragraphs) {
    if (countWords(paragraph) <= maxWords) {
      pieces.push(paragraph);
      continue;
    }
    let buffer = '';
    for (const sentence of splitSentences(paragraph)) {
      if (buffer && countWords(buffer + ' ' + sentence) > maxWords) {
        pieces.push(buffer);
        buffer = sentence;
      } else {
        buffer = buffer ? buffer + ' ' + sentence : sentence;
      }
    }
    if (buffer) pieces.push(buffer);
  }

  const chunks: string[] = [];
  let current = '';
  for (const piece of pieces) {
    const candidate = current ? current + '\n\n' + piece : piece;
    if (current && countWords(candidate) > maxWords) {
      chunks.push(current);
      current = piece;
    } else {
      current = candidate;
    }
  }
  if (current) chunks.push(current);
  return chunks.length ? chunks : [text.trim()];
}

export function titleFromText(text: string, maxLength = 64): string {
  const firstLine = splitParagraphs(text)[0] ?? text;
  const cleaned = firstLine.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxLength) return capitalize(cleaned) || 'Без названия';
  const cut = cleaned.slice(0, maxLength);
  const lastSpace = cut.lastIndexOf(' ');
  const result = (lastSpace > 20 ? cut.slice(0, lastSpace) : cut).replace(/[,;:.\-–—\s]+$/, '');
  return capitalize(result) + '…';
}

function capitalize(value: string): string {
  return value ? value[0].toUpperCase() + value.slice(1) : value;
}

/** Мягкая проверка языка: доля кириллических букв среди всех букв. */
export function cyrillicShare(text: string): number {
  const letters = text.match(/\p{L}/gu) ?? [];
  if (!letters.length) return 0;
  const cyrillic = letters.filter((ch) => /[А-Яа-яЁё]/.test(ch)).length;
  return cyrillic / letters.length;
}
