import { Logger } from '../utils/Logger.js';
import { ProcessManager } from '../process/ProcessManager.js';
import { TokenChecker } from '../claude/TokenChecker.js';
import { TaskRepository } from '../bitrix/TaskRepository.js';
import { TaskSelector } from '../task/TaskSelector.js';
import { TaskExecutor } from '../task/TaskExecutor.js';
import { AppConfig } from '../config/Config.js';
import { BitrixTask } from '../types/Task.js';

/**
 * Главная бизнес-логика на один тик.
 *
 * Порядок намеренно такой:
 *   1. running > 0?      → ничего не делать
 *   2. список задач      → если пусто, выходим (НЕ зовём claude)
 *   3. токены            → дорогой вызов, делаем только если есть, что делать
 *   4. выбор задач       → по важности и сложности
 *   5. последовательное выполнение
 *
 * Раньше токены проверялись ДО списка — это спавнило `claude` каждый тик
 * даже при пустой очереди. Теперь — только когда реально надо.
 *
 * Внутри тика задачи запускаются ПОСЛЕДОВАТЕЛЬНО (после первой задачи токенов
 * становится меньше, проще не гоняться за гонками).
 */
export class Orchestrator {
  constructor(
    private readonly config: AppConfig,
    private readonly processes: ProcessManager,
    private readonly tokens: TokenChecker,
    private readonly tasksRepo: TaskRepository,
    private readonly selector: TaskSelector,
    private readonly executor: TaskExecutor,
    private readonly logger: Logger,
  ) {}

  async tick(): Promise<void> {
    this.logger.info('=== tick start ===');
    try {
      if (this.processes.isAnyRunning()) {
        this.logger.info(
          `Активных обработчиков: ${this.processes.count()} ` +
            `(${this.processes.ids().join(', ')}). Пропускаю.`,
        );
        return;
      }

      // 1) сначала дешёвый Bitrix-вызов: есть ли вообще задачи?
      const pending = await this.tasksRepo.list({
        groupId: this.config.bitrix.groupId,
        responsibleId: this.config.bitrix.responsibleId,
        status: this.config.bitrix.taskStatus,
      });
      if (pending.length === 0) {
        this.logger.info('Очередь пуста — пропускаю проверку токенов.');
        return;
      }

      // 2) только теперь дорогой вызов claude — ради проверки квоты
      const remaining = await this.tokens.getRemainingPercent();
      if (remaining > this.config.claude.tokenThresholdHigh) {
        this.logger.info(
          `Токенов ${remaining}% > ${this.config.claude.tokenThresholdHigh}% (HIGH). Пропускаю.`,
        );
        return;
      }

      const toRun = this.pickTasks(pending, remaining);
      this.logger.info(`Выбрано задач к запуску: ${toRun.length}`);

      for (const task of toRun) {
        if (!this.processes.acquire(task.id)) {
          this.logger.warn(`Слот для task=${task.id} уже занят. Пропуск.`);
          continue;
        }
        try {
          await this.executor.execute(task);
        } catch (e) {
          this.logger.error(
            `Задача ${task.id} провалилась: ${(e as Error).message}`,
          );
        } finally {
          this.processes.release(task.id);
        }
      }
    } catch (e) {
      this.logger.error(`Тик упал: ${(e as Error).message}`);
    } finally {
      this.logger.info('=== tick end ===');
    }
  }

  private pickTasks(pending: BitrixTask[], tokensRemaining: number): BitrixTask[] {
    if (tokensRemaining > this.config.claude.tokenThresholdLow) {
      const easy = this.selector.pickEasy(pending, this.config.tasks.easyTaskLimit);
      this.logger.info(
        `Режим "среднй" (${tokensRemaining}%). Лёгких задач: ${easy.length}.`,
      );
      return easy;
    }
    const one = this.selector.pickOne(pending);
    this.logger.info(
      `Режим "экономия" (${tokensRemaining}%). Беру 1 самую лёгкую задачу.`,
    );
    return one ? [one] : [];
  }
}
