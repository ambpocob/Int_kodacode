import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDiff, blocksToPlainText } from '../src/diff.js';

test('одинаковый текст не содержит изменённых фрагментов', () => {
  const text = 'Первое предложение текста.\n\nВторое предложение текста.';
  const diff = buildDiff(text, text);
  assert.equal(diff.changedWords, 0);
  const marks = diff.blocks.flatMap((block) => block.segs.filter((segment) => segment.c));
  assert.equal(marks.length, 0);
});

test('изменённые слова попадают в подсветку', () => {
  const source = 'Данный метод является основным способом анализа.';
  const result = 'Этот способ представляет собой ключевой инструмент разбора.';
  const diff = buildDiff(source, result);
  assert.ok(diff.changedWords > 0, 'должны быть изменённые слова');
  assert.equal(diff.totalWords, 7);

  const marked = diff.blocks
    .flatMap((block) => block.segs.filter((segment) => segment.c))
    .map((segment) => segment.t)
    .join(' ');
  assert.match(marked, /инструмент/);
});

test('текст результата восстанавливается из блоков', () => {
  const source = 'Первый абзац исходника.\n\nВторой абзац исходника.';
  const result = 'Первый абзац результата.\n\nВторой абзац результата.';
  const diff = buildDiff(source, result);
  const plain = blocksToPlainText(diff.blocks);
  assert.equal(plain, 'Первый абзац результата.\n\nВторой абзац результата.');
});

test('новый абзац целиком помечается как изменённый', () => {
  const source = 'Один абзац.';
  const result = 'Один абзац.\n\nСовершенно новый абзац с другим содержанием.';
  const diff = buildDiff(source, result);
  assert.equal(diff.blocks.length, 2);
  const second = diff.blocks[1];
  assert.ok(second.segs.every((segment) => segment.c));
});
