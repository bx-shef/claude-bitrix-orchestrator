import { posix } from 'node:path';

/**
 * Безопасное имя файла из произвольной строки.
 *
 * Защищает от:
 *  - path traversal (`../`, `..\`, абсолютных путей),
 *  - shell/FS-метасимволов в имени,
 *  - конструкций `.` и `..`,
 *  - пустого имени.
 *
 * Не защищает от:
 *  - коллизий (вызывающий должен сам обеспечить уникальность, если важно),
 *  - reserved-имён Windows (NUL, CON и т.п.) — на Linux/Mac не актуально.
 */
export function sanitizeFilename(name: string): string {
  // 1. Нормализуем разделители: `\\` → `/`, чтобы posix.basename корректно
  //    срезал директории даже у Windows-стилевых путей.
  const normalized = name.replace(/\\/g, '/');

  // 2. Берём только последний компонент пути.
  let base = posix.basename(normalized);

  // 3. Нейтрализуем «директивные» имена.
  if (base === '..' || base === '.' || base === '') {
    base = 'file';
  }

  // 4. Заменяем небезопасные символы (включая управляющие 0x00..0x1f).
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');

  // 5. Ограничиваем длину. На большинстве файловых систем лимит 255 байт
  //    на сегмент, у нас 200 — с запасом под мультибайтовый UTF-8.
  const trimmed = cleaned.slice(0, 200);

  return trimmed || 'file';
}
