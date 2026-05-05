import { Bitrix24Client } from './Bitrix24Client.js';
import { AttachedFile } from '../types/Task.js';
import { Logger } from '../utils/Logger.js';

/**
 * Резолв вложений задачи в скачиваемые файлы.
 *
 * UF_TASK_WEBDAV_FILES — массив строк-идентификаторов вида "n1234".
 * Префикс 'n' нужно убрать, получим id для disk.attachedObject.get,
 * у которого есть поле DOWNLOAD_URL (полный URL уже с авторизацией).
 *
 * Параллелизация: запросы к разным id выполняются одновременно через
 * Promise.allSettled. SDK сам соблюдает лимиты Bitrix24 (~2 req/sec).
 * Если у задачи стабильно десятки вложений — переключайтесь на
 * `actions.v2.batch.make` (до 50 вызовов в одном HTTP), но для типичных
 * 1–5 файлов на задачу parallel-allSettled в самый раз.
 */
export class FileRepository {
  constructor(
    private readonly client: Bitrix24Client,
    private readonly logger: Logger,
  ) {}

  async resolveAttachedFiles(attachmentIds: string[]): Promise<AttachedFile[]> {
    if (attachmentIds.length === 0) return [];

    const settled = await Promise.allSettled(
      attachmentIds.map((rawId) => this.resolveOne(rawId)),
    );

    const files: AttachedFile[] = [];
    settled.forEach((result, i) => {
      if (result.status === 'fulfilled' && result.value !== null) {
        files.push(result.value);
      } else if (result.status === 'rejected') {
        this.logger.warn(
          `Не удалось получить вложение ${attachmentIds[i]}: ` +
            (result.reason as Error).message,
        );
      }
      // status === 'fulfilled' && value === null — это валидное «пропустить»,
      // resolveOne уже залогировал детали.
    });
    return files;
  }

  private async resolveOne(rawId: string): Promise<AttachedFile | null> {
    const id = String(rawId).replace(/^n/, '');
    if (!id) return null;

    const obj = await this.client.call<Record<string, unknown> | null>(
      'disk.attachedObject.get',
      { id },
    );
    if (!obj) return null;

    const downloadUrl = String(obj.DOWNLOAD_URL ?? obj.downloadUrl ?? '');
    if (!downloadUrl) {
      this.logger.warn(`У вложения ${id} нет DOWNLOAD_URL`);
      return null;
    }

    return {
      id: String(obj.ID ?? obj.id ?? id),
      name: String(obj.NAME ?? obj.name ?? `file_${id}`),
      downloadUrl,
    };
  }
}
