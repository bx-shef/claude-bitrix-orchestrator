import {
  Logger as B24Logger,
  ConsoleHandler,
  JsonFormatter,
  LineFormatter,
  LogLevel as B24LogLevel,
  StreamHandler,
} from '@bitrix24/b24jssdk';

/**
 * Тонкий фасад над логгером из @bitrix24/b24jssdk.
 *
 * Зачем нужен:
 *  1) сохраняем существующий синхронный публичный API (debug/info/warn/error/child),
 *     чтобы не переписывать ~12 callers'ов на async;
 *  2) маппим наш короткий уровень (debug|info|warn|error) на 8-уровневую шкалу b24
 *     (DEBUG..EMERGENCY): warn → WARNING;
 *  3) в production (`NODE_ENV=production`) — JSON-вывод в stdout (parsable для
 *     DevOps: ELK/Loki/awk), в development — человекочитаемая строка в консоль.
 *
 * Вызовы методов b24-логгера возвращают Promise — мы их не дожидаемся (fire-and-forget),
 * глотаем ошибки в .catch(), чтобы краш самого логирования не валил бизнес-логику.
 */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const NAME_TO_B24_LEVEL: Record<LogLevel, B24LogLevel> = {
  debug: B24LogLevel.DEBUG,
  info: B24LogLevel.INFO,
  warn: B24LogLevel.WARNING,
  error: B24LogLevel.ERROR,
};

const isProduction = (): boolean => process.env.NODE_ENV === 'production';

function buildHandler(level: LogLevel) {
  const b24Level = NAME_TO_B24_LEVEL[level];
  if (isProduction()) {
    const handler = new StreamHandler(b24Level, { stream: process.stdout });
    handler.setFormatter(new JsonFormatter());
    return handler;
  }
  const handler = new ConsoleHandler(b24Level, { useStyles: false });
  handler.setFormatter(new LineFormatter());
  return handler;
}

export class Logger {
  private readonly inner: B24Logger;

  constructor(
    private readonly channel: string,
    private readonly level: LogLevel = 'info',
  ) {
    this.inner = new B24Logger(channel).pushHandler(buildHandler(level));
  }

  debug(message: string, ctx: Record<string, unknown> = {}): void {
    void this.inner.debug(message, ctx).catch(() => {});
  }

  info(message: string, ctx: Record<string, unknown> = {}): void {
    void this.inner.info(message, ctx).catch(() => {});
  }

  warn(message: string, ctx: Record<string, unknown> = {}): void {
    void this.inner.warning(message, ctx).catch(() => {});
  }

  error(message: string, ctx: Record<string, unknown> = {}): void {
    void this.inner.error(message, ctx).catch(() => {});
  }

  child(scope: string): Logger {
    return new Logger(`${this.channel}:${scope}`, this.level);
  }
}
