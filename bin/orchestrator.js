#!/usr/bin/env node
/**
 * Тонкая обёртка для запуска оркестратора как команды.
 *
 * После `npm install -g .` (или после публикации — `npm install -g <pkg>`)
 * становится доступна команда `claude-bitrix-orchestrator` в PATH.
 *
 * Зачем wrapper: shebang в скомпилированный TS не всегда переезжает чисто
 * (зависит от версии tsc и формата модуля), а здесь мы пишем shebang явно.
 */
import('../dist/index.js').catch((err) => {
  console.error('Не смог запустить оркестратор:', err);
  process.exit(1);
});
