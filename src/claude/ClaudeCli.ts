import { spawn } from 'node:child_process';
import { Logger } from '../utils/Logger.js';

export interface ClaudeRunOptions {
  prompt: string;
  workdir?: string;
  /** Дополнительные директории, которые claude увидит в своём контексте. */
  addDirs?: string[];
  timeoutMs?: number;
  /**
   * Whitelist инструментов. Если задан — claude не сможет использовать
   * ничего, кроме перечисленного. Например: ['Read', 'Edit'].
   * Имена инструментов: Read, Write, Edit, Bash, Glob, Grep, WebFetch, ...
   */
  allowedTools?: string[];
  /** Blacklist инструментов. Перечисленное claude использовать не сможет. */
  disallowedTools?: string[];
  /**
   * Текст, который добавится к встроенному системному промпту claude
   * (через --append-system-prompt). Используется для safety-инструкций.
   */
  appendSystemPrompt?: string;
}

export interface ClaudeRunResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

/**
 * Обёртка над терминальным режимом Claude Code: `claude -p [...]`
 * с передачей промпта через STDIN.
 *
 * Почему stdin, а не аргумент:
 *   - не упираемся в ARG_MAX (~128 KiB на Linux),
 *   - длинный промпт не светится в `ps aux` и логах процессов.
 *
 * Известный баг (anthropics/claude-code#7263): на больших stdin
 * (>~7000 символов) headless-режим иногда возвращает пустой stdout с exit 0.
 * Обходы — в комментариях issue.
 *
 * Имена флагов (`--allowedTools`, `--disallowedTools`, `--append-system-prompt`)
 * соответствуют claude-code на момент написания. Если в вашей версии CLI
 * имена другие — поменяйте в buildArgs() ниже.
 */
export class ClaudeCli {
  /** Защитный потолок в памяти на stdout/stderr (16 MiB), чтобы не словить OOM. */
  private static readonly MAX_BUFFER_BYTES = 16 * 1024 * 1024;

  constructor(
    private readonly cli: string,
    private readonly logger: Logger,
  ) {}

  async run(options: ClaudeRunOptions): Promise<ClaudeRunResult> {
    const args = this.buildArgs(options);

    this.logger.debug(
      `spawn ${this.cli} ${args.join(' ')} (prompt: ${options.prompt.length} chars via stdin)`,
    );

    // AbortController даёт чистую отмену через сигнал — ребёнка убьёт само
    // ядро/runtime, не нужно отдельно ловить ссылку и звать .kill().
    const ac = new AbortController();
    let timedOut = false;
    const timeoutHandle = options.timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          ac.abort();
        }, options.timeoutMs)
      : null;

    try {
      return await this.spawnAndCollect(args, options, ac.signal, () => timedOut);
    } finally {
      if (timeoutHandle) clearTimeout(timeoutHandle);
    }
  }

  private buildArgs(options: ClaudeRunOptions): string[] {
    const args: string[] = ['-p'];

    if (options.allowedTools && options.allowedTools.length > 0) {
      args.push('--allowedTools', options.allowedTools.join(','));
    }
    if (options.disallowedTools && options.disallowedTools.length > 0) {
      args.push('--disallowedTools', options.disallowedTools.join(','));
    }
    if (options.appendSystemPrompt && options.appendSystemPrompt.trim()) {
      args.push('--append-system-prompt', options.appendSystemPrompt);
    }
    for (const dir of options.addDirs ?? []) {
      args.push('--add-dir', dir);
    }
    return args;
  }

  private spawnAndCollect(
    args: string[],
    options: ClaudeRunOptions,
    signal: AbortSignal,
    isTimedOut: () => boolean,
  ): Promise<ClaudeRunResult> {
    return new Promise((resolve, reject) => {
      const proc = spawn(this.cli, args, {
        cwd: options.workdir,
        env: process.env,
        signal,
        stdio: ['pipe', 'pipe', 'pipe'],
      });

      let stdout = '';
      let stderr = '';
      let stdoutTruncated = false;
      let stderrTruncated = false;

      proc.stdout.on('data', (chunk: Buffer) => {
        if (stdout.length + chunk.length > ClaudeCli.MAX_BUFFER_BYTES) {
          stdoutTruncated = true;
          return;
        }
        stdout += chunk.toString('utf8');
      });
      proc.stderr.on('data', (chunk: Buffer) => {
        if (stderr.length + chunk.length > ClaudeCli.MAX_BUFFER_BYTES) {
          stderrTruncated = true;
          return;
        }
        stderr += chunk.toString('utf8');
      });

      // EPIPE случится, если ребёнок умер до того, как мы дописали промпт.
      proc.stdin.on('error', (err: NodeJS.ErrnoException) => {
        if (err.code !== 'EPIPE') {
          this.logger.warn(`stdin error: ${err.message}`);
        }
      });

      proc.on('error', (err) => {
        if (isTimedOut()) {
          reject(new Error(`Claude CLI timeout after ${options.timeoutMs}ms`));
        } else {
          reject(err);
        }
      });

      proc.on('close', (code) => {
        if (stdoutTruncated) {
          this.logger.warn(
            `stdout превысил ${ClaudeCli.MAX_BUFFER_BYTES} байт и был обрезан`,
          );
        }
        if (stderrTruncated) {
          this.logger.warn(
            `stderr превысил ${ClaudeCli.MAX_BUFFER_BYTES} байт и был обрезан`,
          );
        }
        resolve({ stdout, stderr, exitCode: code ?? -1 });
      });

      proc.stdin.end(options.prompt, 'utf8');
    });
  }
}
