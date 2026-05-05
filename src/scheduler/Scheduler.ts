import cron, { ScheduledTask } from 'node-cron';
import { Logger } from '../utils/Logger.js';
import { Orchestrator } from '../orchestrator/Orchestrator.js';

/**
 * Шедулер на node-cron.
 *
 * Защита от перекрытия тиков: если предыдущий тик ещё не закончился (например,
 * в нём выполняется задача), новый тик пропускается. Это критично — без флага
 * busy при медленной задаче (>5 минут) шедулер начнёт штамповать новые тики.
 *
 * Также делаем "boot tick" сразу после старта, чтобы не ждать первой
 * границы cron (5 минут).
 */
export class Scheduler {
  private job: ScheduledTask | null = null;
  private busy = false;

  constructor(
    private readonly cronExpr: string,
    private readonly orchestrator: Orchestrator,
    private readonly logger: Logger,
  ) {}

  start(): void {
    if (!cron.validate(this.cronExpr)) {
      throw new Error(`Невалидное cron-выражение: "${this.cronExpr}"`);
    }
    this.logger.info(`Стартую расписание "${this.cronExpr}"`);

    this.job = cron.schedule(this.cronExpr, () => {
      void this.runTick('cron');
    });
    this.job.start();

    // Сразу один прогон, чтобы не ждать ближайшую границу
    void this.runTick('boot');
  }

  stop(): void {
    this.job?.stop();
    this.job = null;
    this.logger.info('Шедулер остановлен');
  }

  private async runTick(trigger: 'cron' | 'boot'): Promise<void> {
    if (this.busy) {
      this.logger.warn(`Тик [${trigger}] пропущен: предыдущий ещё работает.`);
      return;
    }
    this.busy = true;
    try {
      await this.orchestrator.tick();
    } catch (e) {
      this.logger.error(`Необработанная ошибка тика: ${(e as Error).message}`);
    } finally {
      this.busy = false;
    }
  }
}
