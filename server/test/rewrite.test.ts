import assert from 'node:assert/strict';
import test from 'node:test';
import { estimateUniqueness } from '../src/uniqueness.js';
import { MockProvider } from '../src/rewrite/mock.js';

const SOURCE =
  'Данный метод является основным способом анализа данных. Исследование позволяет выявить основные ' +
  'тенденции развития системы образования. Автор отмечает, что в 2019 году было проведено 12 экспериментов, ' +
  'которые показали значительный рост эффективности. Полученные результаты важно учитывать при ' +
  'формировании стратегии развития.';

test('идентичный текст даёт низкую оценку уникальности', () => {
  const estimate = estimateUniqueness(SOURCE, SOURCE);
  assert.equal(estimate.score, 0);
});

test('переписанный текст даёт оценку выше исходной', () => {
  const rewritten =
    'Этот способ представляет собой ключевой инструмент разбора сведений. Изучение даёт возможность ' +
    'обнаружить ключевые направленности становления структуры образования. Исследователь указывает, что ' +
    'в 2019 году проведено 12 экспериментов, показавших значительный рост результативности. Полученные ' +
    'итоги существенно учитывать при становлении стратегии развития.';
  const estimate = estimateUniqueness(SOURCE, rewritten);
  assert.ok(estimate.score > 40, `ожидали заметный рост, получили ${estimate.score}`);
});

test('mock-провайдер меняет формулировки, но сохраняет числа и имена', async () => {
  const provider = new MockProvider();
  const { text: rewritten, usage } = await provider.rewriteChunk(SOURCE);

  assert.notEqual(rewritten, SOURCE);
  assert.match(rewritten, /2019/);
  assert.match(rewritten, /12/);
  // Демо-режим не тратит токены — статистика должна это видеть.
  assert.equal(usage, null);

  const estimate = estimateUniqueness(SOURCE, rewritten);
  assert.ok(estimate.score > 10, `mock должен менять текст, получили ${estimate.score}%`);
});
