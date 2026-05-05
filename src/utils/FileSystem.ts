import { promises as fs, createWriteStream } from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { Logger } from './Logger.js';

/**
 * Минимальные утилиты файловой системы.
 * downloadFile: если файл уже существует — не качаем повторно (по требованию).
 */
export class FileSystem {
  constructor(private readonly logger: Logger) {}

  async ensureDir(dir: string): Promise<void> {
    await fs.mkdir(dir, { recursive: true });
  }

  async exists(p: string): Promise<boolean> {
    try {
      await fs.access(p);
      return true;
    } catch {
      return false;
    }
  }

  async downloadFile(url: string, destPath: string): Promise<void> {
    if (await this.exists(destPath)) {
      this.logger.debug(`Файл уже есть, пропускаю: ${destPath}`);
      return;
    }
    await this.ensureDir(path.dirname(destPath));
    const res = await fetch(url);
    if (!res.ok || !res.body) {
      throw new Error(`Не удалось скачать ${url}: HTTP ${res.status}`);
    }
    await pipeline(
      Readable.fromWeb(res.body as unknown as WebReadableStream<Uint8Array>),
      createWriteStream(destPath),
    );
    this.logger.info(`Скачано: ${destPath}`);
  }

  taskDir(rootDir: string, taskId: number): string {
    return path.join(rootDir, String(taskId));
  }
}
