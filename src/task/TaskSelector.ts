import { BitrixTask } from '../types/Task.js';
import { ComplexityEstimator } from './ComplexityEstimator.js';

/**
 * Выбор задач из пула для оркестратора.
 *
 * Правила сортировки (стабильно от запуска к запуску):
 *   1) ВАЖНОСТЬ (`priority` Bitrix) по убыванию — важные раньше.
 *      В Bitrix 0=низкая, 1=средняя, 2=высокая → больший priority = важнее.
 *   2) СЛОЖНОСТЬ (story points) по возрастанию — лёгкие раньше.
 *      Если story points не заданы у задачи (null) — она идёт в конец своей
 *      группы важности (предпочитаем задачу, про которую знаем, что она лёгкая).
 *   3) ДАТА СОЗДАНИЯ (`createdDate`) по возрастанию — старые задачи раньше.
 *      Это «честность к ожидающим»: если две задачи равны по важности и сложности,
 *      раньше пойдёт та, которая дольше висит в очереди. Пустая дата уходит в конец.
 *
 * Этим компарером пользуются оба режима выбора:
 *   - pickEasy(N) — берём N первых (наиболее важные + самые лёгкие в группе);
 *   - pickOne()   — берём ровно одну (самую важную, среди равных — самую лёгкую,
 *                   среди равных — самую старую).
 *
 * При низких токенах берём 1 задачу, и теперь это будет САМАЯ ВАЖНАЯ из лёгких,
 * а не просто самая лёгкая. Это намеренно: важные задачи не должны простаивать
 * только потому, что у нас мало токенов — лишь бы они вообще двигались.
 */
export class TaskSelector {
  constructor(private readonly estimator: ComplexityEstimator) {}

  pickEasy(tasks: BitrixTask[], limit: number): BitrixTask[] {
    if (limit <= 0) return [];
    return [...tasks].sort((a, b) => this.compare(a, b)).slice(0, limit);
  }

  pickOne(tasks: BitrixTask[]): BitrixTask | null {
    if (tasks.length === 0) return null;
    const sorted = [...tasks].sort((a, b) => this.compare(a, b));
    return sorted[0] ?? null;
  }

  private compare(a: BitrixTask, b: BitrixTask): number {
    // 1) важность: больше priority — раньше
    const dp = (b.priority ?? 0) - (a.priority ?? 0);
    if (dp !== 0) return dp;

    // 2) сложность: меньше story points — раньше; null — в конец
    const sa = this.estimator.score(a);
    const sb = this.estimator.score(b);
    if (sa !== null || sb !== null) {
      if (sa === null) return 1;
      if (sb === null) return -1;
      if (sa !== sb) return sa - sb;
    }

    // 3) дата создания: раньше = первее. Пустая дата уходит в конец.
    return TaskSelector.compareCreatedDate(a.createdDate, b.createdDate);
  }

  /**
   * ISO-строки `2026-05-05T08:00:00+03:00` лексикографически совпадают с
   * хронологическим порядком, поэтому localeCompare достаточно. Bitrix может
   * прислать формат `2026-05-05 08:00:00` — он тоже сравним строкой.
   * Пустая строка означает «дата неизвестна» → в конец.
   */
  private static compareCreatedDate(a: string, b: string): number {
    const aEmpty = !a;
    const bEmpty = !b;
    if (aEmpty && bEmpty) return 0;
    if (aEmpty) return 1;
    if (bEmpty) return -1;
    return a.localeCompare(b);
  }
}
