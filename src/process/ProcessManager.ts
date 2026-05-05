import { Logger } from '../utils/Logger.js';

/**
 * Учёт активно выполняющихся обработчиков задач.
 *
 * Хранение в памяти процесса — этого достаточно: оркестратор работает в одном
 * долгоживущем процессе, и шедулер блокирует параллельные тики на верхнем
 * уровне. Если в будущем потребуется HA / несколько инстансов — замените
 * реализацию на Redis SET с TTL по тому же интерфейсу.
 */
export class ProcessManager {
  private readonly running = new Set<number>();

  constructor(private readonly logger: Logger) {}

  isAnyRunning(): boolean {
    return this.running.size > 0;
  }

  count(): number {
    return this.running.size;
  }

  ids(): number[] {
    return [...this.running];
  }

  /** true, если слот успешно занят. false, если задача уже выполняется. */
  acquire(taskId: number): boolean {
    if (this.running.has(taskId)) return false;
    this.running.add(taskId);
    this.logger.debug(`Захвачен слот task=${taskId}; занято=${this.running.size}`);
    return true;
  }

  release(taskId: number): void {
    this.running.delete(taskId);
    this.logger.debug(`Освобождён слот task=${taskId}; занято=${this.running.size}`);
  }
}
