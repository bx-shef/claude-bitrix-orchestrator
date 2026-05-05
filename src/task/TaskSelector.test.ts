import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { TaskSelector } from './TaskSelector.js';
import { ComplexityEstimator } from './ComplexityEstimator.js';
import type { BitrixTask } from '../types/Task.js';

const makeTask = (id: number, overrides: Partial<BitrixTask> = {}): BitrixTask => ({
  id,
  title: '',
  description: '',
  responsibleId: 0,
  groupId: 0,
  status: 2,
  priority: 1,
  timeEstimate: 0,
  createdBy: 0,
  attachmentIds: [],
  storyPoints: null,
  ...overrides,
});

describe('TaskSelector', () => {
  const selector = new TaskSelector(new ComplexityEstimator());

  describe('сортировка по важности (priority)', () => {
    test('важные задачи идут раньше неважных независимо от сложности', () => {
      const importantHard = makeTask(1, { priority: 2, storyPoints: 13 });
      const unimportantEasy = makeTask(2, { priority: 0, storyPoints: 1 });
      const picked = selector.pickEasy([unimportantEasy, importantHard], 2);
      assert.deepEqual(
        picked.map((t) => t.id),
        [importantHard.id, unimportantEasy.id],
      );
    });

    test('priority по убыванию: 2, 1, 0', () => {
      const high = makeTask(1, { priority: 2, storyPoints: 5 });
      const med = makeTask(2, { priority: 1, storyPoints: 5 });
      const low = makeTask(3, { priority: 0, storyPoints: 5 });
      const picked = selector.pickEasy([low, high, med], 3);
      assert.deepEqual(
        picked.map((t) => t.id),
        [high.id, med.id, low.id],
      );
    });
  });

  describe('сортировка по сложности (story points) внутри одной важности', () => {
    test('меньше story points → раньше', () => {
      const easy = makeTask(1, { priority: 1, storyPoints: 1 });
      const medium = makeTask(2, { priority: 1, storyPoints: 3 });
      const hard = makeTask(3, { priority: 1, storyPoints: 8 });
      const picked = selector.pickEasy([hard, easy, medium], 3);
      assert.deepEqual(
        picked.map((t) => t.id),
        [easy.id, medium.id, hard.id],
      );
    });

    test('задачи без story points идут в конец группы важности', () => {
      const known = makeTask(1, { priority: 1, storyPoints: 8 });
      const unknown = makeTask(2, { priority: 1, storyPoints: null });
      const picked = selector.pickEasy([unknown, known], 2);
      assert.deepEqual(
        picked.map((t) => t.id),
        [known.id, unknown.id],
      );
    });

    test('но важная задача без story points всё равно бьёт неважную с ними', () => {
      // подтверждает, что null-story-points не "штрафует" важность
      const importantUnknown = makeTask(1, { priority: 2, storyPoints: null });
      const unimportantEasy = makeTask(2, { priority: 0, storyPoints: 1 });
      const picked = selector.pickEasy([unimportantEasy, importantUnknown], 2);
      assert.deepEqual(
        picked.map((t) => t.id),
        [importantUnknown.id, unimportantEasy.id],
      );
    });
  });

  describe('pickEasy', () => {
    test('уважает лимит', () => {
      const tasks = [
        makeTask(1, { priority: 2, storyPoints: 1 }),
        makeTask(2, { priority: 1, storyPoints: 1 }),
        makeTask(3, { priority: 0, storyPoints: 1 }),
      ];
      assert.equal(selector.pickEasy(tasks, 2).length, 2);
    });

    test('лимит 0 → пустой массив', () => {
      assert.deepEqual(
        selector.pickEasy([makeTask(1, { storyPoints: 1 })], 0),
        [],
      );
    });

    test('пустой вход → пустой массив', () => {
      assert.deepEqual(selector.pickEasy([], 5), []);
    });

    test('не мутирует исходный массив', () => {
      const input = [
        makeTask(3, { priority: 0, storyPoints: 8 }),
        makeTask(1, { priority: 2, storyPoints: 1 }),
        makeTask(2, { priority: 1, storyPoints: 3 }),
      ];
      const snapshot = input.map((t) => t.id);
      selector.pickEasy(input, 3);
      assert.deepEqual(
        input.map((t) => t.id),
        snapshot,
      );
    });
  });

  describe('pickOne', () => {
    test('возвращает самую важную, среди равных — самую лёгкую', () => {
      const a = makeTask(1, { priority: 2, storyPoints: 5 });
      const b = makeTask(2, { priority: 2, storyPoints: 1 }); // тоже важная, но легче
      const c = makeTask(3, { priority: 0, storyPoints: 1 }); // лёгкая, но не важная
      assert.equal(selector.pickOne([a, b, c])?.id, b.id);
    });

    test('пустой вход → null', () => {
      assert.equal(selector.pickOne([]), null);
    });
  });
});
