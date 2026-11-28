import assert from 'node:assert/strict';
import test from 'node:test';
import { checkEntities } from '../src/entities.js';

test('находит потерянные числа, даты и имена', () => {
  const source =
    'В 2019 году Иван Петров опубликовал работу, где привёл 42 примера и 17,5 процента прироста.';
  const result = 'Иван Петров опубликовал работу, где привёл несколько примеров и небольшой прирост.';

  const report = checkEntities(source, result);
  const values = report.missing.map((item) => item.value);

  assert.ok(values.includes('42'), 'число 42 должно считаться потерянным');
  assert.ok(values.includes('17,5'), 'число 17,5 должно считаться потерянным');
  assert.ok(
    values.some((value) => value.includes('2019')),
    'дата должна считаться потерянной',
  );
  assert.ok(!values.includes('Иван Петров'), 'имя сохранено — потерь быть не должно');
  assert.ok(report.missingRatio > 0);
});

test('сохранённые сущности не считаются потерянными', () => {
  const source = 'Согласно ГОСТ 7.1, в 2020 году вышло 15 изданий.';
  const result = 'По ГОСТ 7.1 в 2020 году увидели свет 15 изданий.';

  const report = checkEntities(source, result);
  assert.equal(report.missing.length, 0, JSON.stringify(report.missing));
});

test('однозначные числа не создают шума', () => {
  const report = checkEntities('В работе 3 раздела.', 'В работе несколько разделов.');
  assert.equal(report.missing.length, 0);
});
