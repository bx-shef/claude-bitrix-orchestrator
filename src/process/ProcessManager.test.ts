import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { ProcessManager } from './ProcessManager.js';
import { Logger } from '../utils/Logger.js';

// Логгер на 'error' чтобы тесты не печатали info-сообщения
const silent = (): Logger => new Logger('test', 'error');

describe('ProcessManager', () => {
  test('стартует пустым', () => {
    const pm = new ProcessManager(silent());
    assert.equal(pm.isAnyRunning(), false);
    assert.equal(pm.count(), 0);
    assert.deepEqual(pm.ids(), []);
  });

  test('acquire(id) занимает слот и возвращает true', () => {
    const pm = new ProcessManager(silent());
    assert.equal(pm.acquire(42), true);
    assert.equal(pm.isAnyRunning(), true);
    assert.equal(pm.count(), 1);
    assert.deepEqual(pm.ids(), [42]);
  });

  test('повторный acquire(id) возвращает false и не увеличивает счётчик', () => {
    const pm = new ProcessManager(silent());
    pm.acquire(7);
    assert.equal(pm.acquire(7), false);
    assert.equal(pm.count(), 1);
  });

  test('release(id) освобождает слот', () => {
    const pm = new ProcessManager(silent());
    pm.acquire(7);
    pm.release(7);
    assert.equal(pm.isAnyRunning(), false);
    assert.equal(pm.count(), 0);
  });

  test('release несуществующего id — не падает', () => {
    const pm = new ProcessManager(silent());
    assert.doesNotThrow(() => pm.release(999));
  });

  test('ids() возвращает копию (внешняя мутация не ломает состояние)', () => {
    const pm = new ProcessManager(silent());
    pm.acquire(1);
    pm.acquire(2);
    const ids = pm.ids();
    ids.length = 0; // пытаемся сломать снаружи
    assert.equal(pm.count(), 2);
  });

  test('после acquire+release+acquire того же id всё работает', () => {
    const pm = new ProcessManager(silent());
    assert.equal(pm.acquire(5), true);
    pm.release(5);
    assert.equal(pm.acquire(5), true);
    assert.equal(pm.count(), 1);
  });
});
