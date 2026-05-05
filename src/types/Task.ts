/**
 * Стандартные статусы задач Bitrix24.
 * Источник правды — настройки портала, но эти значения соответствуют дефолту.
 */
export enum TaskStatus {
  New = 1,
  Pending = 2, // "Ждёт выполнения" — целевой статус для оркестратора
  InProgress = 3,
  WaitingForControl = 4,
  Completed = 5,
  Deferred = 6,
  Declined = 7,
}

export interface BitrixTask {
  id: number;
  title: string;
  description: string;
  responsibleId: number;
  groupId: number;
  status: number;
  /**
   * Важность задачи (Bitrix PRIORITY).
   *   0 = низкая, 1 = средняя (по умолчанию), 2 = высокая.
   * Используется как первичный ключ сортировки в TaskSelector — важные раньше.
   */
  priority: number;
  timeEstimate: number;
  createdBy: number;
  /**
   * ISO-строка даты создания задачи (Bitrix отдаёт `createdDate` / `CREATED_DATE`).
   * Используется как третий ключ сортировки в `TaskSelector` — старые раньше.
   * Пустая строка = поле отсутствует (не должно случаться в норме); такие
   * задачи уйдут в конец своей группы важности+сложности.
   */
  createdDate: string;
  /** Строки вида "n1234" (id из disk.attachedObject). */
  attachmentIds: string[];
  /**
   * Story points из UF-поля (имя поля настраивается в env: STORY_POINTS_FIELD).
   * null означает "поле не задано" — в этом случае сложность считается
   * неизвестной и задача идёт в конец своей группы важности.
   */
  storyPoints: number | null;
}

export interface TaskComment {
  id: number;
  postDate: string;
  authorId: number;
  postMessage: string;
}

export interface AttachedFile {
  id: string;
  name: string;
  downloadUrl: string;
}
