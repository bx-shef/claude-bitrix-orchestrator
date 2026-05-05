import { promises as fs } from 'node:fs';
import path from 'node:path';
import { Logger } from '../utils/Logger.js';

export interface CleanupReport {
  scanned: number;
  deleted: number;
  kept: number;
  errors: number;
}

/**
 * Чистка временной папки с вложениями задач.
 *
 * Удаляет вложенные ДИРЕКТОРИИ (папки задач), у которых mtime старше
 * `maxAgeMs`. Файлы в корне `tempDir` не трогает — они могут быть служебными.
 *
 * Идемпотентность: безопасно вызывать сколько угодно раз. Если папки нет —
 * не падаем, просто возвращаем нулевой отчёт.
 *
 * Запускается отдельным cron-расписанием из `index.ts` (по умолчанию ежедневно
 * в 03:00). Не пересекается с тиками оркестратора, потому что чистит только
 * те папки, которые СТАРШЕ retention (а активная задача только что обновила
 * mtime на своей папке скачиванием файлов).
 */
export class TempCleaner {
  constructor(
    private readonly tempDir: string,
    private readonly maxAgeMs: number,
    private readonly logger: Logger,
  ) {}

  /**
   * @param now  «текущее время» в мс — параметр для тестируемости.
   */
  async clean(now: number = Date.now()): Promise<CleanupReport> {
    const report: CleanupReport = { scanned: 0, deleted: 0, kept: 0, errors: 0 };

    let entries: string[];
    try {
      entries = await fs.readdir(this.tempDir);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') {
        this.logger.debug(`tempDir не существует, чистить нечего: ${this.tempDir}`);
        return report;
      }
      this.logger.error(`Не смог прочитать ${this.tempDir}: ${(e as Error).message}`);
      report.errors += 1;
      return report;
    }

    for (const entry of entries) {
      const fullPath = path.join(this.tempDir, entry);
      try {
        const stat = await fs.stat(fullPath);
        if (!stat.isDirectory()) continue; // только директории
        report.scanned += 1;

        const ageMs = now - stat.mtimeMs;
        if (ageMs > this.maxAgeMs) {
          await fs.rm(fullPath, { recursive: true, force: true });
          report.deleted += 1;
          this.logger.info(
            `Удалена устаревшая папка (${Math.round(ageMs / 86_400_000)} дн.): ${fullPath}`,
          );
        } else {
          report.kept += 1;
        }
      } catch (e) {
        this.logger.warn(`Не смог обработать ${fullPath}: ${(e as Error).message}`);
        report.errors += 1;
      }
    }

    this.logger.info(
      `Очистка ${this.tempDir}: scanned=${report.scanned}, ` +
        `deleted=${report.deleted}, kept=${report.kept}, errors=${report.errors}`,
    );
    return report;
  }
}
