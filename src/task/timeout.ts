/**
 * Резолв таймаута выполнения задачи в Claude.
 *
 * Приоритет (сверху вниз):
 *   1. timeEstimate из самой задачи (Bitrix24 хранит в секундах) → миллисекунды.
 *   2. CLAUDE_RUN_TIMEOUT_MS из env (миллисекунды).
 *   3. Дефолт 2 часа.
 *
 * Чистая функция, без зависимостей — легко тестируется и переиспользуется.
 */

export const DEFAULT_TASK_TIMEOUT_MS = 2 * 60 * 60 * 1000; // 2 часа

export type TimeoutSource = 'task' | 'env' | 'default';

export interface ResolvedTimeout {
  ms: number;
  source: TimeoutSource;
}

/**
 * Возвращает таймаут и источник, из которого он был взят.
 * Источник полезен для логов — видно, почему именно столько.
 *
 * @param taskTimeEstimateSeconds  значение TIME_ESTIMATE задачи в секундах (0 = не задано)
 * @param envTimeoutMs             значение из env в миллисекундах (null = переменной нет)
 */
export function resolveTaskTimeoutMs(
  taskTimeEstimateSeconds: number,
  envTimeoutMs: number | null,
): ResolvedTimeout {
  if (taskTimeEstimateSeconds > 0) {
    return { ms: taskTimeEstimateSeconds * 1000, source: 'task' };
  }
  if (envTimeoutMs !== null && envTimeoutMs > 0) {
    return { ms: envTimeoutMs, source: 'env' };
  }
  return { ms: DEFAULT_TASK_TIMEOUT_MS, source: 'default' };
}
