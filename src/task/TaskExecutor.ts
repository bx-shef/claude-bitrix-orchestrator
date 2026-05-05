import path from 'node:path';
import { TaskRepository } from '../bitrix/TaskRepository.js';
import { ChatRepository } from '../bitrix/ChatRepository.js';
import { FileRepository } from '../bitrix/FileRepository.js';
import { ClaudeCli } from '../claude/ClaudeCli.js';
import { FileSystem } from '../utils/FileSystem.js';
import { Logger } from '../utils/Logger.js';
import { sanitizeFilename } from '../utils/sanitizeFilename.js';
import { BitrixTask, TaskComment, TaskStatus, AttachedFile } from '../types/Task.js';
import { resolveTaskTimeoutMs } from './timeout.js';

export interface TaskExecutorOptions {
  tempDir: string;
  /** null = брать из задачи, иначе из дефолта 2ч (см. resolveTaskTimeoutMs). */
  claudeRunTimeoutMs: number | null;
  /** Whitelist инструментов claude. Пустой массив = ограничений нет. */
  claudeAllowedTools: string[];
  /** Blacklist инструментов claude. */
  claudeDisallowedTools: string[];
  /** Текст, добавляемый к встроенному системному промпту claude. */
  claudeAppendSystemPrompt: string;
}

interface DownloadedAttachment {
  name: string;
  absolutePath: string;
}

/**
 * Полный жизненный цикл выполнения одной задачи.
 *
 * Файлы и Claude:
 *  - вложения скачиваются в `${TEMP_DIR}/<taskId>/` (idempotent, параллельно);
 *  - имена санитизируются через sanitizeFilename + путь верифицируется
 *    на выход за пределы taskFolder (defense in depth);
 *  - claude запускается с `cwd = taskFolder`, `--add-dir taskFolder` и
 *    safety-инструкциями в `--append-system-prompt`;
 *  - в промпте список файлов абсолютными путями + явное указание прочитать их.
 *
 * Если постановщик вернёт задачу на доработку — Bitrix вернёт её в статус 2/3,
 * и следующий тик оркестратора заберёт её снова. Контекст уже будет включать
 * комментарий постановщика.
 */
export class TaskExecutor {
  constructor(
    private readonly tasks: TaskRepository,
    private readonly chat: ChatRepository,
    private readonly files: FileRepository,
    private readonly claude: ClaudeCli,
    private readonly fs: FileSystem,
    private readonly options: TaskExecutorOptions,
    private readonly logger: Logger,
  ) {}

  async execute(input: BitrixTask): Promise<void> {
    const log = this.logger.child(`task#${input.id}`);
    log.info(`Старт обработки: "${input.title}"`);

    try {
      // 1) актуальное состояние
      const task = await this.tasks.getById(input.id);

      // 2) флаг приёмки постановщиком
      await this.tasks.setRequireResult(task.id);

      // 3) перевод "В работу" — может упасть, если уже не в "Ждёт выполнения"
      try {
        await this.tasks.start(task.id);
      } catch (e) {
        log.warn(`tasks.task.start пропущен: ${(e as Error).message}`);
      }

      // 4) описание
      const description
        = task.description.trim().length > 0 ? task.description : task.title;

      // 5) вложения — параллельно
      const taskFolder = path.resolve(this.fs.taskDir(this.options.tempDir, task.id));
      await this.fs.ensureDir(taskFolder);

      const attachments = await this.files.resolveAttachedFiles(task.attachmentIds);
      const downloaded = await this.downloadAllInParallel(attachments, taskFolder, log);

      // 6) контекст из чата (без [ERROR_LOG])
      const messages = await this.chat.listMessagesForContext(task.id);
      const context = this.buildContext(messages);

      // 7) промпт + таймаут + вызов
      const prompt = this.buildPrompt({
        title: task.title,
        description,
        context,
        filesDir: taskFolder,
        files: downloaded,
      });

      const timeout = resolveTaskTimeoutMs(
        task.timeEstimate,
        this.options.claudeRunTimeoutMs,
      );
      log.info(
        `Таймаут запуска: ${timeout.ms} мс (источник: ${timeout.source}). `
        + `Папка задачи: ${taskFolder} (файлов: ${downloaded.length})`,
      );

      const result = await this.claude.run({
        prompt,
        workdir: taskFolder,
        addDirs: [taskFolder],
        timeoutMs: timeout.ms,
        allowedTools: this.options.claudeAllowedTools,
        disallowedTools: this.options.claudeDisallowedTools,
        appendSystemPrompt: this.options.claudeAppendSystemPrompt,
      });

      // 8) обработка результата
      if (result.exitCode !== 0) {
        const msg
          = `Claude CLI завершился с кодом ${result.exitCode}.\n`
            + `stderr (первые 4000 символов):\n${result.stderr.slice(0, 4000)}`;
        await this.chat.addErrorMessage(task.id, msg);
        throw new Error(`Claude exit ${result.exitCode}`);
      }

      const answer = (result.stdout ?? '').trim();
      if (!answer) {
        const msg = 'Claude вернул пустой ответ (stdout пустой при exit 0).';
        await this.chat.addErrorMessage(task.id, msg);
        throw new Error(msg);
      }

      await this.chat.addResultMessage(task.id, answer);
      await this.tasks.complete(task.id);
      log.info(
        `Задача отправлена на контроль (ожидаемый статус ${TaskStatus.WaitingForControl}).`,
      );
    } catch (e) {
      const err = e as Error;
      log.error(`Сбой выполнения: ${err.message}`);
      try {
        await this.chat.addErrorMessage(input.id, err.message);
      } catch (e2) {
        log.error(`Не смог записать ошибку в чат: ${(e2 as Error).message}`);
      }
      throw err;
    }
  }

  /**
   * Скачать все вложения параллельно. Каждый промис изолирован — провал
   * одной закачки не валит остальные. Имена санитизируются + путь
   * проверяется на выход за пределы папки задачи.
   */
  private async downloadAllInParallel(
    attachments: AttachedFile[],
    taskFolder: string,
    log: Logger,
  ): Promise<DownloadedAttachment[]> {
    if (attachments.length === 0) return [];

    const settled = await Promise.allSettled(
      attachments.map((a, i) => this.downloadOne(a, i, taskFolder)),
    );

    const downloaded: DownloadedAttachment[] = [];
    settled.forEach((r, i) => {
      if (r.status === 'fulfilled') {
        downloaded.push(r.value);
      } else {
        log.warn(`Не скачал ${attachments[i].name}: ${(r.reason as Error).message}`);
      }
    });
    return downloaded;
  }

  private async downloadOne(
    a: AttachedFile,
    index: number,
    taskFolder: string,
  ): Promise<DownloadedAttachment> {
    let safe = sanitizeFilename(a.name);
    // если sanitize свёл всё к "file" — добавляем индекс, чтобы избежать
    // коллизий между несколькими испорченными именами в одной задаче
    if (safe === 'file') safe = `file_${index + 1}`;

    const dest = path.join(taskFolder, safe);

    // Defense in depth: проверяем что итоговый путь не вышел за taskFolder.
    // С корректным sanitizeFilename это невозможно, но проверка дешёвая.
    const destAbs = path.resolve(dest);
    const folderAbs = path.resolve(taskFolder);
    if (destAbs !== folderAbs && !destAbs.startsWith(folderAbs + path.sep)) {
      throw new Error(
        `Путь вышел за пределы папки задачи: ${destAbs} ∉ ${folderAbs}`,
      );
    }

    await this.fs.downloadFile(a.downloadUrl, dest);
    return { name: safe, absolutePath: destAbs };
  }

  private buildContext(messages: TaskComment[]): string {
    if (messages.length === 0) return '(пусто)';
    return messages
      .slice()
      .sort((a, b) => a.postDate.localeCompare(b.postDate))
      .map(
        (m) =>
          `--- ${m.postDate} | автор #${m.authorId} ---\n${m.postMessage.trim()}`,
      )
      .join('\n\n');
  }

  private buildPrompt(p: {
    title: string;
    description: string;
    context: string;
    filesDir: string;
    files: DownloadedAttachment[];
  }): string {
    let filesBlock: string;
    if (p.files.length > 0) {
      const fileList = p.files
        .map((f, i) => `  ${i + 1}. ${f.absolutePath}`)
        .join('\n');
      filesBlock
        = `Рабочая директория: ${p.filesDir}\n`
          + `К задаче приложено ${p.files.length} файл(ов). Абсолютные пути:\n`
          + fileList
          + `\n\n`
          + `ВАЖНО: ПРЕЖДЕ ЧЕМ начать выполнять задачу — ПРОЧИТАЙ КАЖДЫЙ из этих файлов\n`
          + `(используй свой Read-tool по абсолютному пути). Файлы содержат значимую\n`
          + `для задачи информацию: спецификации, исходные данные, скриншоты, дампы и т.п.\n`
          + `Не пропускай этот шаг.`;
    } else {
      filesBlock = `Рабочая директория: ${p.filesDir}\nВложений у задачи нет.`;
    }

    return [
      'Ты автономный исполнитель задач из Bitrix24. Выполни задачу полностью, опираясь на:',
      '  • заголовок и описание,',
      '  • контекст обсуждения (комментарии чата, без логов ошибок),',
      '  • приложенные файлы (если есть).',
      '',
      `# Заголовок\n${p.title}`,
      '',
      `# Описание\n${p.description}`,
      '',
      `# Контекст обсуждения\n${p.context}`,
      '',
      `# Вложения\n${filesBlock}`,
      '',
      '# Что сделать',
      '1. Если есть вложения — сначала прочитай их (см. блок «Вложения»).',
      '2. Выполни задачу.',
      '3. Если для выполнения тебе нужны уточнения — сформулируй вопросы списком.',
      '4. В конце дай ИТОГ в формате, удобном постановщику. Этот ответ будет записан',
      '   в задачу как результат.',
    ].join('\n');
  }
}
