import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { ComplexityEstimator } from './ComplexityEstimator.js';
import type { BitrixTask } from '../types/Task.js';

const baseTask = (overrides: Partial<BitrixTask> = {}): BitrixTask => ({
  id: 1,
  title: '',
  description: '',
  responsibleId: 0,
  groupId: 0,
  status: 2,
  priority: 1,
  timeEstimate: 0,
  createdBy: 0,
  createdDate: '',
  attachmentIds: [],
  storyPoints: null,
  ...overrides,
});

describe('ComplexityEstimator', () => {
  const e = new ComplexityEstimator();

  test('возвращает story points если они заданы', () => {
    assert.equal(e.score(baseTask({ storyPoints: 5 })), 5);
  });

  test('возвращает null если story points не заданы', () => {
    assert.equal(e.score(baseTask({ storyPoints: null })), null);
  });

  test('0 story points — валидное значение, не null', () => {
    // тривиальная задача: 0 SP ≠ "неизвестно"
    assert.equal(e.score(baseTask({ storyPoints: 0 })), 0);
  });

  test('игнорирует description, файлы, priority, timeEstimate', () => {
    // Главная фишка новой реализации: только storyPoints влияет на score.
    const a = baseTask({
      storyPoints: 3,
      description: 'short',
      priority: 1,
      attachmentIds: [],
      timeEstimate: 0,
    });
    const b = baseTask({
      storyPoints: 3,
      description: 'x'.repeat(10000),
      priority: 2,
      attachmentIds: ['n1', 'n2', 'n3'],
      timeEstimate: 36000,
    });
    assert.equal(e.score(a), e.score(b));
  });

  test('детерминирован', () => {
    const t = baseTask({ storyPoints: 8 });
    assert.equal(e.score(t), e.score(t));
  });

  test('больше story points → больше сложность (монотонность)', () => {
    const small = e.score(baseTask({ storyPoints: 1 }));
    const big = e.score(baseTask({ storyPoints: 13 }));
    assert.ok((small as number) < (big as number));
  });
});
