import { Bitrix24Client } from './Bitrix24Client.js';
import { BitrixTask } from '../types/Task.js';
import { Logger } from '../utils/Logger.js';

export interface TaskFilter {
  groupId?: number | null;
  responsibleId?: number | null;
  status?: number;
}

/**
 * Репозиторий задач Bitrix24.
 *
 * Замечания по API tasks.task.*:
 *  - tasks.task.list возвращает result = { tasks: [...], total: N }, элементы в camelCase.
 *  - tasks.task.update принимает fields в camelCase. Поле "требует приёмки постановщиком"
 *    исторически называется TASK_CONTROL ('Y'/'N'); в современном tasks.task.* SDK
 *    маппит его в camelCase taskControl. Шлём оба ключа на всякий случай —
 *    это безопасно, лишние ключи Bitrix игнорирует.
 *  - tasks.task.complete с включённым taskControl=Y переводит задачу в статус 4
 *    (ждёт контроля), чего нам и нужно для "отправить на контроль постановщику".
 *  - story points: имя поля приходит из конфига (не UF, штатное поле задачи).
 */
export class TaskRepository {
  private static readonly BASE_SELECT = [
    'ID',
    'TITLE',
    'DESCRIPTION',
    'RESPONSIBLE_ID',
    'GROUP_ID',
    'STATUS',
    'PRIORITY',
    'TIME_ESTIMATE',
    'CREATED_BY',
    'CREATED_DATE',
    'UF_TASK_WEBDAV_FILES',
  ];

  private readonly selectFields: string[];

  constructor(
    private readonly client: Bitrix24Client,
    private readonly logger: Logger,
    private readonly storyPointsField: string,
  ) {
    // Уникализируем — на случай если пользователь укажет одно из базовых.
    this.selectFields = Array.from(
      new Set([...TaskRepository.BASE_SELECT, this.storyPointsField]),
    );
  }

  /** Список задач по фильтру. */
  async list(filter: TaskFilter): Promise<BitrixTask[]> {
    const bxFilter = this.buildFilter(filter);
    this.logger.debug(
      `tasks.task.list filter=${JSON.stringify(bxFilter)} `
      + `select=[${this.selectFields.join(',')}]`,
    );
    const result = await this.client.call<{ tasks: unknown[] }>('tasks.task.list', {
      filter: bxFilter,
      select: this.selectFields,
      // start: 0 — берём первую страницу (50 задач). Для больших объёмов
      // переключайтесь на actions.v2.fetchList в Bitrix24Client.
    });
    const raw = result?.tasks ?? [];
    const tasks = raw.map((r) => this.mapTask(r as Record<string, unknown>));
    if (tasks.length === 0) {
      this.logger.info(
        `Найдено задач: 0 (фильтр ${JSON.stringify(bxFilter)})`,
      );
    } else {
      const ids = tasks.map((t) => `#${t.id}`).join(',');
      this.logger.info(`Найдено задач: ${tasks.length} [${ids}]`);
      this.logger.debug(
        `Детали: [${tasks.map((t) => `#${t.id}(p${t.priority},sp${t.storyPoints},${t.createdDate})`).join(', ')}]`,
      );
    }
    return tasks;
  }

  async getById(id: number): Promise<BitrixTask> {
    const result = await this.client.call<{ task: Record<string, unknown> }>(
      'tasks.task.get',
      { taskId: id, select: this.selectFields },
    );
    return this.mapTask(result.task);
  }

  /** Включить требование приёмки постановщиком (taskControl = Y). */
  async setRequireResult(id: number): Promise<void> {
    await this.client.call('tasks.task.update', {
      taskId: id,
      fields: {
        taskControl: 'Y',
        TASK_CONTROL: 'Y', // legacy-ключ — на старых порталах
      },
    });
  }

  /** Перевести в "В работе". Может фейлиться, если уже не в "Ждёт выполнения". */
  async start(id: number): Promise<void> {
    await this.client.call('tasks.task.start', { taskId: id });
  }

  /**
   * Завершить задачу. С taskControl=Y задача уйдёт на статус 4 (ждёт контроля),
   * что и означает "отправить на контроль постановщику".
   */
  async complete(id: number): Promise<void> {
    await this.client.call('tasks.task.complete', { taskId: id });
  }

  private buildFilter(filter: TaskFilter): Record<string, unknown> {
    const f: Record<string, unknown> = {};
    if (filter.status !== undefined) f.STATUS = filter.status;
    if (filter.groupId) f.GROUP_ID = filter.groupId;
    if (filter.responsibleId) f.RESPONSIBLE_ID = filter.responsibleId;
    return f;
  }

  /** Унификация: tasks.task.* отдаёт camelCase, на легаси-порталах бывает UPPER. */
  private mapTask(raw: Record<string, unknown>): BitrixTask {
    const pick = <T = unknown>(...keys: string[]): T | undefined => {
      for (const k of keys) {
        if (raw[k] !== undefined && raw[k] !== null) return raw[k] as T;
      }
      return undefined;
    };

    const filesRaw = pick<unknown[]>('ufTaskWebdavFiles', 'UF_TASK_WEBDAV_FILES') ?? [];

    // story points: пробуем имя из env и его camelCase-вариант — современный
    // tasks.task.* отдаёт штатные поля в camelCase.
    // @todo Когда уточним имя поля — оставить только реально используемый ключ
    //   и убрать pick из двух вариантов (это упростит mapTask).
    const camelStoryPointsField = this.toCamelCase(this.storyPointsField);
    const rawSP = pick(this.storyPointsField, camelStoryPointsField);

    return {
      id: Number(pick('id', 'ID') ?? 0),
      title: String(pick('title', 'TITLE') ?? ''),
      description: String(pick('description', 'DESCRIPTION') ?? ''),
      responsibleId: Number(pick('responsibleId', 'RESPONSIBLE_ID') ?? 0),
      groupId: Number(pick('groupId', 'GROUP_ID') ?? 0),
      status: Number(pick('status', 'STATUS') ?? 0),
      priority: Number(pick('priority', 'PRIORITY') ?? 1),
      timeEstimate: Number(pick('timeEstimate', 'TIME_ESTIMATE') ?? 0),
      createdBy: Number(pick('createdBy', 'CREATED_BY') ?? 0),
      createdDate: String(pick('createdDate', 'CREATED_DATE') ?? ''),
      attachmentIds: filesRaw.map((x) => String(x)),
      storyPoints: this.parseStoryPoints(rawSP),
    };
  }

  private parseStoryPoints(raw: unknown): number | null {
    if (raw === null || raw === undefined || raw === '' || raw === false) {
      return null;
    }
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  }

  /** STORY_POINTS -> storyPoints */
  private toCamelCase(snakeUpper: string): string {
    const parts = snakeUpper.toLowerCase().split('_').filter(Boolean);
    if (parts.length === 0) return snakeUpper;
    return (
      parts[0]
      + parts
        .slice(1)
        .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
        .join('')
    );
  }
}
