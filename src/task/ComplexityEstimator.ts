import { BitrixTask } from '../types/Task.js';

/**
 * Оценка сложности задачи строго по story points.
 *
 * Чем больше — тем сложнее. Если story points не заданы (null) — возвращаем
 * null, и `TaskSelector` будет отправлять такие задачи в конец сортировки в
 * пределах их группы важности.
 *
 * Стратегия. Если у вас есть свой сигнал сложности (например, чек-листы или
 * другая UF-метка) — наследуйтесь от этого класса и переопределите score().
 */
export class ComplexityEstimator {
  /**
   * @returns story points как сложность; null если поле не заполнено.
   *  0 — валидное значение (тривиальная задача), не путать с null.
   */
  score(task: BitrixTask): number | null {
    return task.storyPoints;
  }
}
