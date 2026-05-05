import { Bitrix24Client } from './Bitrix24Client.js';
import { TaskComment } from '../types/Task.js';
import { Logger } from '../utils/Logger.js';

/**
 * Работа с чатом задачи (комментарии).
 *
 * API task.commentitem.* — старого образца, ключи в UPPER_SNAKE_CASE.
 *
 * "Лог ошибок" определяем по префиксу [ERROR_LOG] в тексте: при чтении контекста
 * такие сообщения отфильтровываются, чтобы не путать Claude собственными
 * прошлыми ошибками. "Итог" помечаем префиксом [RESULT].
 */
export class ChatRepository {
  static readonly ERROR_PREFIX = '[ERROR_LOG]';
  static readonly RESULT_PREFIX = '[RESULT]';

  constructor(
    private readonly client: Bitrix24Client,
    private readonly logger: Logger,
  ) {}

  async listMessages(taskId: number): Promise<TaskComment[]> {
    const result = await this.client.call<unknown[]>('task.commentitem.getlist', {
      TASKID: taskId,
    });
    const arr = Array.isArray(result) ? result : [];
    return arr.map((r) => this.mapComment(r as Record<string, unknown>));
  }

  /** Все сообщения, кроме лога ошибок — для построения контекста. */
  async listMessagesForContext(taskId: number): Promise<TaskComment[]> {
    const all = await this.listMessages(taskId);
    return all.filter((m) => !m.postMessage.startsWith(ChatRepository.ERROR_PREFIX));
  }

  async addMessage(taskId: number, message: string): Promise<number> {
    const id = await this.client.call<number | string>('task.commentitem.add', {
      TASKID: taskId,
      FIELDS: { POST_MESSAGE: message },
    });
    return Number(id);
  }

  async addErrorMessage(taskId: number, error: string): Promise<number> {
    const text = `${ChatRepository.ERROR_PREFIX}\n${error}`;
    return this.addMessage(taskId, text);
  }

  /**
   * Записать "итог" в чат задачи.
   *
   * @todo На моём портале есть нативный метод `tasks.task.result.add` —
   *  заменить эту реализацию на его вызов, тогда коммент будет помечен
   *  как "результат" нативно, без текстового префикса [RESULT].
   *  Примерно так:
   *
   *    const id = await this.client.call<number>('tasks.task.result.add', {
   *      taskId,
   *      text: message,
   *    });
   *    return id;
   *
   *  После замены подумать, оставлять ли фильтрацию [RESULT]-префикса в
   *  listMessagesForContext (для совместимости со старыми тасками — да,
   *  иначе выпилить).
   */
  async addResultMessage(taskId: number, message: string): Promise<number> {
    const text = `${ChatRepository.RESULT_PREFIX}\n${message}`;
    return this.addMessage(taskId, text);
  }

  private mapComment(raw: Record<string, unknown>): TaskComment {
    return {
      id: Number(raw.ID ?? raw.id ?? 0),
      postDate: String(raw.POST_DATE ?? raw.postDate ?? ''),
      authorId: Number(raw.AUTHOR_ID ?? raw.authorId ?? 0),
      postMessage: String(raw.POST_MESSAGE ?? raw.postMessage ?? ''),
    };
  }
}
