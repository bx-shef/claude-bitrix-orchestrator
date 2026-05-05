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

  /** Одиночный вызов любого REST-метода. Возвращает поле `result` (через getData()). */
  async call<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const requestId = this.rid(method);
    this.logger.debug(`call ${method} (${requestId})`);
    const response = await this.b24.actions.v2.call.make({ method, params, requestId });
    if (!response.isSuccess) {
      throw new Error(
        `Bitrix24 ${method} failed: ${response.getErrorMessages().join('; ')}`,
      );
    }
    return response.getData() as T;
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
    this.logger.debug(`callList ${method} (${requestId})`);
    const response = await this.b24.actions.v2.callList.make({
      method,
      params,
      idKey,
      requestId,
    });
    if (!response.isSuccess) {
      throw new Error(
        `Bitrix24 ${method} failed: ${response.getErrorMessages().join('; ')}`,
      );
    }
    return (response.getData() ?? []) as T[];
  }
}
