import { B24Hook } from '@bitrix24/b24jssdk';
import { Logger } from '../utils/Logger.js';

/**
 * Тонкая обёртка над официальным @bitrix24/b24jssdk (B24Hook).
 *
 * Цели:
 *  - единая точка вызова (логирование, generation requestId, нормализация ошибок),
 *  - изолировать остальной код от деталей SDK — если SDK обновится, правка будет здесь.
 *
 * Доступные методы SDK:
 *  - actions.v2.call.make      — одиночный вызов
 *  - actions.v2.callList.make  — получить весь список разом (с пагинацией внутри)
 *  - actions.v2.fetchList.make — потоковый генератор (для больших списков)
 *  - actions.v2.batch.make     — батч до 50 вызовов
 *
 * См. https://bitrix24.github.io/b24jssdk/docs/getting-started/
 */
export class Bitrix24Client {
  private readonly b24: B24Hook;
  private seq = 0;

  constructor(
    webhookUrl: string,
    private readonly logger: Logger,
  ) {
    this.b24 = B24Hook.fromWebhookUrl(webhookUrl);
  }

  /** Уникальный requestId для трассировки в логах SDK. */
  private rid(method: string): string {
    this.seq += 1;
    return `${method}-${Date.now()}-${this.seq}`;
  }

  /**
   * Одиночный вызов любого REST-метода. Возвращает поле `result` (через getData()).
   *
   * Подробный лог запроса/ответа уходит в `debug` — на `info` остаётся только
   * ошибка, чтобы прод-лог не захлёбывался деталями каждого call.
   */
  async call<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const requestId = this.rid(method);
    const startedAt = Date.now();
    this.logger.debug(`→ ${method} ${this.formatParams(params)} (${requestId})`);
    try {
      const response = await this.b24.actions.v2.call.make({ method, params, requestId });
      if (!response.isSuccess) {
        const msg = response.getErrorMessages().join('; ');
        this.logger.error(
          `✗ ${method} (${requestId}) ${Date.now() - startedAt}ms: ${msg}`,
        );
        throw new Error(`Bitrix24 ${method} failed: ${msg}`);
      }
      const data = response.getData() as T;
      this.logger.debug(
        `← ${method} (${requestId}) ${Date.now() - startedAt}ms ${this.summarizeData(data)}`,
      );
      return data;
    } catch (e) {
      // Сетевая/таймаут-ошибка — Bitrix-обёртку уже залогировали выше.
      if ((e as Error).message?.startsWith('Bitrix24 ')) throw e;
      this.logger.error(
        `✗ ${method} (${requestId}) ${Date.now() - startedAt}ms: ${(e as Error).message}`,
      );
      throw e;
    }
  }

  /**
   * Полный список с автоматической пагинацией.
   * `idKey` — поле уникального идентификатора в элементах (обычно 'id' или 'ID').
   */
  async callList<T>(
    method: string,
    params: Record<string, unknown> = {},
    idKey: string = 'id',
  ): Promise<T[]> {
    const requestId = this.rid(method);
    const startedAt = Date.now();
    this.logger.debug(
      `→ ${method} (callList) ${this.formatParams(params)} (${requestId})`,
    );
    try {
      const response = await this.b24.actions.v2.callList.make({
        method,
        params,
        idKey,
        requestId,
      });
      if (!response.isSuccess) {
        const msg = response.getErrorMessages().join('; ');
        this.logger.error(
          `✗ ${method} (callList,${requestId}) ${Date.now() - startedAt}ms: ${msg}`,
        );
        throw new Error(`Bitrix24 ${method} failed: ${msg}`);
      }
      const data = (response.getData() ?? []) as T[];
      this.logger.debug(
        `← ${method} (callList,${requestId}) ${Date.now() - startedAt}ms `
        + `${data.length} элементов`,
      );
      return data;
    } catch (e) {
      if ((e as Error).message?.startsWith('Bitrix24 ')) throw e;
      this.logger.error(
        `✗ ${method} (callList,${requestId}) ${Date.now() - startedAt}ms: ${(e as Error).message}`,
      );
      throw e;
    }
  }

  /**
   * Сериализация params для лога. Ограничение по длине — чтобы выбор полей
   * `select` (длинный массив) не засорял stdout.
   *
   * NB: REST-параметры список/обновление содержат только id + filter + select.
   * PII (заголовки/описания задач) сюда не попадает — это input для запроса,
   * а не для записи. Если в будущем появятся методы, шлющие тексты — расширь
   * редакцию (например, скрывать поле `fields.description`).
   */
  private formatParams(params: Record<string, unknown>): string {
    if (!params || Object.keys(params).length === 0) return '{}';
    let s: string;
    try {
      s = JSON.stringify(params);
    } catch {
      s = '<unserializable>';
    }
    const MAX = 800;
    return s.length > MAX ? `${s.slice(0, MAX)}…(+${s.length - MAX})` : s;
  }

  /** Краткая сводка по ответу для лога: либо длина массива, либо ключи объекта. */
  private summarizeData(data: unknown): string {
    if (Array.isArray(data)) return `(array len=${data.length})`;
    if (data && typeof data === 'object') {
      const obj = data as Record<string, unknown>;
      const keys = Object.keys(obj);
      const list = obj.tasks ?? obj.items;
      if (Array.isArray(list)) return `(${keys.join(',')}; tasks=${list.length})`;
      return `(${keys.join(',')})`;
    }
    return `(${typeof data})`;
  }
}
