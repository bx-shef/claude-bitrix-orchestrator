import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { resolveTaskTimeoutMs, DEFAULT_TASK_TIMEOUT_MS } from './timeout.js';

describe('resolveTaskTimeoutMs', () => {
  test('берёт timeEstimate из задачи (секунды → миллисекунды)', () => {
    const r = resolveTaskTimeoutMs(3600, 60_000);
    assert.equal(r.ms, 3_600_000);
    assert.equal(r.source, 'task');
  });

  test('timeEstimate в задаче имеет приоритет над env', () => {
    // задача 30 минут, env 1 минута — побеждает задача
    const r = resolveTaskTimeoutMs(1800, 60_000);
    assert.equal(r.ms, 1_800_000);
    assert.equal(r.source, 'task');
  });

  test('timeEstimate=0 (не задан) → берём env', () => {
    const r = resolveTaskTimeoutMs(0, 60_000);
    assert.equal(r.ms, 60_000);
    assert.equal(r.source, 'env');
  });

  test('timeEstimate=0 и env=null → дефолт 2 часа', () => {
    const r = resolveTaskTimeoutMs(0, null);
    assert.equal(r.ms, DEFAULT_TASK_TIMEOUT_MS);
    assert.equal(r.source, 'default');
  });

  test('дефолт ровно 2 часа в миллисекундах', () => {
    assert.equal(DEFAULT_TASK_TIMEOUT_MS, 2 * 60 * 60 * 1000);
  });

  test('env=0 не считается валидным значением → дефолт', () => {
    const r = resolveTaskTimeoutMs(0, 0);
    assert.equal(r.source, 'default');
  });

  test('отрицательный timeEstimate (битые данные) → пропускаем дальше по цепочке', () => {
    const r = resolveTaskTimeoutMs(-10, 60_000);
    assert.equal(r.source, 'env');
  });
});
