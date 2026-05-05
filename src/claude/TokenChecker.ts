import { ClaudeCli } from './ClaudeCli.js';
import { Logger } from '../utils/Logger.js';

/**
 * Получение остатка токенов в процентах.
 *
 * У Claude CLI нет машиночитаемой команды "квота".
 * Реализация по умолчанию: спрашиваем у самой модели через короткий промпт,
 * ожидаем ОДНО число 0..100. Это компромисс — модель не всегда знает реальный
 * остаток. Если у вас есть более точный источник (счётчик в файле, /cost,
 * Anthropic Admin API) — переопределите класс через DI в src/index.ts.
 *
 * Fail-safe: при любой проблеме возвращаем 100% — Orchestrator при таком
 * значении НИЧЕГО не запустит (порог HIGH=70 по умолчанию). Это безопасное
 * поведение: лучше ничего не делать, чем сжечь все токены при сбое проверки.
 */
export class TokenChecker {
  private static readonly PROMPT
    = 'Сколько процентов лимита токенов у тебя осталось до сброса? '
      + 'Ответь СТРОГО одним целым числом от 0 до 100 без слов, без знака процента, без точки. '
      + 'Если не знаешь точно — ответь 100.';

  private static readonly TIMEOUT_MS = 60_000;

  constructor(
    private readonly claude: ClaudeCli,
    private readonly logger: Logger,
  ) {}

  /** Возвращает процент остатка 0..100. На ошибках возвращает 100 (fail-safe). */
  async getRemainingPercent(): Promise<number> {
    try {
      const res = await this.claude.run({
        prompt: TokenChecker.PROMPT,
        timeoutMs: TokenChecker.TIMEOUT_MS,
      });

      if (res.exitCode !== 0) {
        this.logger.warn(`Token check exit ${res.exitCode}: ${res.stderr.slice(0, 500)}`);
        return 100;
      }

      const match = res.stdout.match(/(\d{1,3})/);
      if (!match) {
        this.logger.warn(`Не смог распарсить ответ Claude по токенам: "${res.stdout}"`);
        return 100;
      }

      const value = Math.max(0, Math.min(100, Number(match[1])));
      this.logger.info(`Остаток токенов: ${value}%`);
      return value;
    } catch (e) {
      this.logger.error(`Token check failed: ${(e as Error).message}`);
      return 100;
    }
  }
}
