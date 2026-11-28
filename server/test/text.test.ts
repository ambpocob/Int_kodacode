import assert from 'node:assert/strict';
import test from 'node:test';
import { chunkText, countWords, splitParagraphs, titleFromText } from '../src/text.js';

test('countWords считает слова, а не пробелы', () => {
  assert.equal(countWords('Привет, мир!'), 2);
  assert.equal(countWords('  несколько   слов\n\nв тексте '), 4);
  assert.equal(countWords(''), 0);
});

test('splitParagraphs склеивает мягкие переносы и держит пустые строки', () => {
  const text = 'Первая строка\nпродолжение строки.\n\nВторой абзац.';
  const paragraphs = splitParagraphs(text);
  assert.deepEqual(paragraphs, ['Первая строка продолжение строки.', 'Второй абзац.']);
});

test('chunkText не превышает лимит слов и сохраняет весь текст', () => {
  const paragraph = 'Это предложение содержит несколько слов для проверки.';
  const text = Array.from({ length: 40 }, () => paragraph).join('\n\n');
  const chunks = chunkText(text, 50);

  assert.ok(chunks.length > 1, 'текст должен разбиться на несколько фрагментов');
  for (const chunk of chunks) {
    assert.ok(countWords(chunk) <= 50, `фрагмент из ${countWords(chunk)} слов превышает лимит`);
  }
  const total = chunks.reduce((sum, chunk) => sum + countWords(chunk), 0);
  assert.equal(total, countWords(text));
});

test('chunkText режет слишком длинный абзац по предложениям', () => {
  const sentence = 'Очень длинное предложение с большим количеством слов для проверки лимита.';
  const text = Array.from({ length: 30 }, () => sentence).join(' ');
  const chunks = chunkText(text, 40);
  assert.ok(chunks.length >= 3);
  for (const chunk of chunks) {
    assert.ok(countWords(chunk) <= 40);
  }
});

test('titleFromText обрезает по границе слова', () => {
  const title = titleFromText('Методология исследования социальных процессов в современном обществе и её особенности', 40);
  assert.ok(title.length <= 41, `слишком длинный заголовок: ${title}`);
  assert.ok(title.endsWith('…'));
  assert.ok(!title.includes('  '));
});
