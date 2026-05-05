import cron from 'node-cron';
import { Config } from './config/Config.js';
import { Logger } from './utils/Logger.js';
import { FileSystem } from './utils/FileSystem.js';
import { Bitrix24Client } from './bitrix/Bitrix24Client.js';
import { TaskRepository } from './bitrix/TaskRepository.js';
import { ChatRepository } from './bitrix/ChatRepository.js';
import { FileRepository } from './bitrix/FileRepository.js';
import { ClaudeCli } from './claude/ClaudeCli.js';
import { TokenChecker } from './claude/TokenChecker.js';
import { ProcessManager } from './process/ProcessManager.js';
import { ComplexityEstimator } from './task/ComplexityEstimator.js';
import { TaskSelector } from './task/TaskSelector.js';
import { TaskExecutor } from './task/TaskExecutor.js';
import { TempCleaner } from './task/TempCleaner.js';
import { Orchestrator } from './orchestrator/Orchestrator.js';
import { Scheduler } from './scheduler/Scheduler.js';

/**
 * Composition root.
 *
 * Здесь собираем граф зависимостей. Никакой бизнес-логики, только wiring.
 * Это единственное место в проекте, где можно/нужно использовать `new`.
 */
async function main(): Promise<void> {
  const config = Config.load();
  const root = new Logger('app', config.logLevel);

  // utilities
  const fsUtil = new FileSystem(root.child('fs'));

  // bitrix
  const bx = new Bitrix24Client(config.bitrix.webhookUrl, root.child('bitrix'));
  const taskRepo = new TaskRepository(
    bx,
    root.child('tasks'),
    config.tasks.storyPointsField,
  );
  const chatRepo = new ChatRepository(bx, root.child('chat'));
  const fileRepo = new FileRepository(bx, root.child('files'));

  // claude
  const claude = new ClaudeCli(config.claude.cli, root.child('claude'));
  const tokens = new TokenChecker(claude, root.child('tokens'));

  // task pipeline
  const procs = new ProcessManager(root.child('procs'));
  const estimator = new ComplexityEstimator();
  const selector = new TaskSelector(estimator);
  const executor = new TaskExecutor(
    taskRepo,
    chatRepo,
    fileRepo,
    claude,
    fsUtil,
    {
      tempDir: config.tasks.tempDir,
      claudeRunTimeoutMs: config.claude.runTimeoutMs,
      claudeAllowedTools: config.claude.allowedTools,
      claudeDisallowedTools: config.claude.disallowedTools,
      claudeAppendSystemPrompt: config.claude.appendSystemPrompt,
    },
    root.child('exec'),
  );

  // orchestration
  const orchestrator = new Orchestrator(
    config,
    procs,
    tokens,
    taskRepo,
    selector,
    executor,
    root.child('orch'),
  );

  // основной шедулер: тики каждые N минут
  const scheduler = new Scheduler(
    config.schedule.cron,
    orchestrator,
    root.child('sched'),
  );
  scheduler.start();

  // отдельный фоновый шедулер: чистка временной папки раз в сутки
  const cleaner = new TempCleaner(
    config.tasks.tempDir,
    config.tasks.tempRetentionDays * 24 * 60 * 60 * 1000,
    root.child('cleaner'),
  );
  const cleanupJob = startCleanupJob(
    config.schedule.cleanupCron,
    cleaner,
    root.child('cleanup'),
  );

  const shutdown = (signal: string): void => {
    root.info(`Получен ${signal}. Останавливаюсь...`);
    scheduler.stop();
    cleanupJob.stop();
    setTimeout(() => process.exit(0), 1500).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  root.info('Приложение запущено.');
}

/**
 * Заводим cron на чистку. Отдельная функция, потому что задача простая —
 * не тащить ради неё весь Scheduler с busy-флагом (чистка идемпотентна).
 */
function startCleanupJob(
  cronExpr: string,
  cleaner: TempCleaner,
  logger: Logger,
): { stop(): void } {
  if (!cron.validate(cronExpr)) {
    throw new Error(`Невалидное cron-выражение для CLEANUP_CRON: "${cronExpr}"`);
  }
  logger.info(`Расписание чистки: "${cronExpr}"`);
  const job = cron.schedule(cronExpr, () => {
    void cleaner.clean().catch((e: unknown) => {
      logger.error(`Чистка упала: ${(e as Error).message}`);
    });
  });
  job.start();
  return { stop: () => job.stop() };
}

main().catch((e) => {
  // Фатальная ошибка при старте — выходим с ненулевым кодом, чтобы supervisor
  // (systemd / pm2) корректно перезапустил процесс.
  console.error('Fatal error during startup:', e);
  process.exit(1);
});
