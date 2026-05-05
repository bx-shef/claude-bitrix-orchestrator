# claude-bitrix-orchestrator

Долгоживущий Node.js-сервис, который по расписанию забирает задачи из Bitrix24 и
выполняет их через Claude CLI с учётом остатка токенов.

## Логика работы (на каждый тик, по умолчанию раз в 5 минут)

1. Если уже есть запущенные обработчики — ничего не делаем.
2. Спрашиваем Bitrix о задачах в нужном статусе. Если очередь пуста — выходим
   (не зовём `claude` ради проверки токенов).
3. Спрашиваем у Claude, сколько процентов лимита токенов осталось.
4. Если **больше 70%** — ничего не делаем.
5. Если **в диапазоне (40%; 70%]** — берём N задач (`EASY_TASK_LIMIT`,
   по умолчанию 3) в порядке: важные раньше, лёгкие раньше.
6. Если **≤ 40%** — берём 1 задачу с тем же порядком (= самую важную,
   среди равных по важности — самую лёгкую).

### Порядок задач: важность × сложность × дата

Сортировка трёхуровневая:

1. **Важность** = поле `priority` Bitrix (`0` низкая, `1` средняя, `2` высокая).
   Большее `priority` идёт в начало очереди.
2. **Сложность** = story points из настраиваемого поля
   (`STORY_POINTS_FIELD`, см. TODO ниже). Меньше очков — раньше. Если у
   задачи поле не заполнено (`null`), она уходит в конец своей группы важности.
3. **Дата создания** (`CREATED_DATE`) — старые задачи раньше. Используется
   как тай-брейкер при равных важности и сложности: «честно к ожидающим»,
   задачи не тонут навечно.

Дальше для каждой выбранной задачи:

1. Получаем актуальный заголовок и описание.
2. Включаем флаг `taskControl` (приёмка постановщиком).
3. Переводим задачу в «В работе».
4. **Параллельно** разрешаем метаданные вложений (`disk.attachedObject.get`)
   и **параллельно** скачиваем файлы в `${TEMP_DIR}/<taskId>/`. Если файл уже
   есть — повторно не качаем. Имена санитизируются от path-traversal.
5. Читаем сообщения чата (кроме помеченных префиксом `[ERROR_LOG]`) и собираем
   контекст.
6. Считаем таймаут запуска и запускаем `claude -p --add-dir <папка задачи>` с
   safety-инструкциями и (опционально) ограничениями на инструменты. Промпт
   через **stdin**, абсолютные пути файлов в промпте + явная инструкция
   прочитать каждый.
7. **На ошибке** — пишем `[ERROR_LOG]` в чат задачи и идём к следующей задаче.
8. **На успехе** — пишем `[RESULT]` в чат и вызываем `tasks.task.complete`. С
   `taskControl=Y` задача уходит в статус «Ждёт контроля».

### Таймаут выполнения задачи

Резолв в три ступени (приоритет сверху вниз):

1. `task.timeEstimate` из самой задачи (Bitrix24 хранит в секундах) → миллисекунды.
2. `CLAUDE_RUN_TIMEOUT_MS` из env (миллисекунды).
3. Дефолт **2 часа**.

### Чистка временных файлов

Отдельный фоновый cron (`CLEANUP_CRON`, по умолчанию `0 3 * * *`) удаляет из
`${TEMP_DIR}` папки задач старше `TEMP_RETENTION_DAYS` дней (по умолчанию 7)
по mtime.

## Безопасность

Это автоматический исполнитель с правами на ваш Bitrix-портал и доступом к
аутентификации `claude`. К безопасности стоит подходить серьёзно.

### Ключевые риски и митигации

| Риск | Митигация |
|---|---|
| **Prompt injection** через описание/комментарии/файлы задачи | Дефолтный safety-prompt в `--append-system-prompt` (см. `src/config/Config.ts`). Можно расширить через `CLAUDE_SYSTEM_PROMPT_APPEND`. |
| Claude через **Bash/WebFetch** делает то, чего не должен (exfiltrate, modify) | `CLAUDE_DISALLOWED_TOOLS` (или строже — `CLAUDE_ALLOWED_TOOLS`). Рекомендуется как минимум `CLAUDE_DISALLOWED_TOOLS=Bash,WebFetch` для задач, где это не нужно. |
| **Path traversal** через имя вложения (`../../etc/passwd`) | `sanitizeFilename` + `path.basename` + явная проверка, что итоговый путь внутри `taskFolder`. Покрыто тестами. |
| **Утечка webhook URL** через коммиты, логи | `.env` в `.gitignore`, права файла `chmod 600`, в логах не выводится. |
| **Утечка `~/.claude` credentials** при компрометации хоста | Запускайте под отдельным системным пользователем (например, `claude-runner` в systemd-юните), его `~/.claude` доступен только ему. |
| **PII в логах** (заголовки/описания задач) | Логи на уровне `info` не содержат содержимого задач, только id и метаданные. На `debug` могут — настраивайте `LOG_LEVEL` для прода. |

### Чек-лист перед прод-запуском

1. `chmod 600 .env`
2. Отдельный системный пользователь под сервис (`useradd -r claude-runner`).
3. Webhook в Bitrix создан с **минимально необходимыми scope**: `tasks`, `disk`,
   `task` (комментарии). Без `crm`, `user`, `entity` и т.п. — лишнее.
4. Установить `CLAUDE_DISALLOWED_TOOLS=Bash,WebFetch` (или строже —
   `CLAUDE_ALLOWED_TOOLS=Read,Edit,Glob,Grep`), если задачи не требуют
   командной строки и сети.
5. Оставить дефолтный `CLAUDE_SYSTEM_PROMPT_APPEND` (safety-prompt), не
   отключать без понимания последствий.
6. Регулярные ревью логов, чтобы не пропустить аномальное поведение.
7. (опционально, на будущее) изоляция в контейнере/VM.

## Производительность

Что сделано для скорости:

- **Список задач — до проверки токенов.** При пустой очереди тик не вызывает
  `claude` вообще. На спокойных порталах это бóльшая часть тиков.
- **Параллельная резолюция вложений.** `disk.attachedObject.get` для всех
  вложений задачи идёт через `Promise.allSettled` одновременно.
- **Параллельная загрузка файлов.** Аналогично — все вложения качаются
  одновременно, провал одной закачки не валит другие.
- **Защитный потолок 16 MiB на stdout/stderr** claude — гарантирует, что
  запущенный процесс не съест память при сбое CLI.

Что осталось как «сделать при необходимости»:

- **Bitrix batch.** Несколько вызовов в одной HTTP-сессии через
  `actions.v2.batch.make` (до 50 за раз). Имеет смысл, если у задач
  стабильно >5 вложений или нужны параллельные обновления нескольких задач.
- **Кэш token check.** Сейчас при каждом непустом тике вызывается claude.
  Если хочется ещё экономнее — кэшировать результат на N минут. Для дефолтных
  5-минутных тиков уже достаточно экономно.

## Архитектура

```
.github/workflows/
├── ci.yml                         # typecheck + tests + build на push/PR
└── release.yml                    # publish в GitHub Packages при release.created

bin/
└── orchestrator.js                # обёртка для глобальной CLI-команды

src/
├── index.ts                       # composition root
├── config/Config.ts               # чтение env + валидация + safety-prompt
├── types/Task.ts                  # доменные типы
├── utils/
│   ├── Logger.ts                  # scoped-логгер
│   ├── FileSystem.ts              # загрузка/проверка файлов
│   ├── sanitizeFilename.ts        # защита от path traversal
│   └── sanitizeFilename.test.ts
├── bitrix/
│   ├── Bitrix24Client.ts          # обёртка над @bitrix24/b24jssdk (B24Hook)
│   ├── TaskRepository.ts          # tasks.task.*
│   ├── ChatRepository.ts          # task.commentitem.*
│   └── FileRepository.ts          # disk.attachedObject.* (параллельно)
├── claude/
│   ├── ClaudeCli.ts               # spawn `claude -p` через stdin, allowed/disallowed tools
│   └── TokenChecker.ts            # запрос остатка токенов
├── process/ProcessManager.ts      # учёт активных обработчиков
├── task/
│   ├── ComplexityEstimator.ts     # сложность = story points
│   ├── TaskSelector.ts            # сортировка: важность DESC, сложность ASC
│   ├── timeout.ts                 # резолв таймаута запуска
│   ├── TempCleaner.ts             # ежедневная чистка временной папки
│   └── TaskExecutor.ts            # полный жизненный цикл задачи
├── orchestrator/Orchestrator.ts   # бизнес-логика тика
└── scheduler/Scheduler.ts         # node-cron + защита от перекрытия
```

Принципы:
- DI через конструкторы. `new` встречается только в `index.ts`.
- `Bitrix24Client` — единственная точка контакта с SDK.
- `TokenChecker`, `ComplexityEstimator` — заменяемые стратегии.

## Требования

- Node.js ≥ 20.6
- Установленный и авторизованный Claude CLI **версии ≥ 2.1** (флаги
  `--allowedTools`, `--disallowedTools`, `--append-system-prompt`,
  `--add-dir` есть начиная с этой ветки; на более старых сборках имена
  отличались — поправить в `src/claude/ClaudeCli.ts.buildArgs()`).
- Входящий webhook Bitrix24 с правами на: `tasks`, `disk`, `task` (комментарии).

## Установка и запуск

### Локальная разработка

```bash
git clone <repo>
cd claude-bitrix-orchestrator
npm install
cp .env.example .env
chmod 600 .env
# отредактируйте .env
npm run dev
```

### Production-сборка из исходников

```bash
npm install
cp .env.example .env
chmod 600 .env
npm run build
npm start
```

### Глобальная команда из локальной сборки

```bash
npm install
npm run build
npm install -g .             # или: npm link

cd /any/dir/with/.env
claude-bitrix-orchestrator
```

### Установка опубликованного пакета

После публикации в GitHub Packages (см. [CI/CD](#cicd)):

```bash
echo "@bx-shef:registry=https://npm.pkg.github.com" > .npmrc
echo "//npm.pkg.github.com/:_authToken=\${NPM_TOKEN}" >> .npmrc
export NPM_TOKEN=ghp_...   # PAT с правом read:packages

npm install -g @bx-shef/claude-bitrix-orchestrator
claude-bitrix-orchestrator
```

### Системный сервис (systemd)

```ini
# /etc/systemd/system/claude-bitrix.service
[Unit]
Description=Claude Bitrix Orchestrator
After=network.target

[Service]
Type=simple
User=claude-runner
WorkingDirectory=/opt/claude-bitrix-orchestrator
ExecStart=/usr/bin/claude-bitrix-orchestrator
Restart=on-failure
RestartSec=10
EnvironmentFile=/opt/claude-bitrix-orchestrator/.env

[Install]
WantedBy=multi-user.target
```

## CI/CD

### CI: проверки на push и PR

`.github/workflows/ci.yml` запускается на каждый push в `main` и каждый PR:
`npm ci` → `typecheck` → `test` → `build`. Матрица Node `20.x` и `22.x`.

### CD: публикация в GitHub Packages при создании Release

`.github/workflows/release.yml` срабатывает на `release.created`:
1. Проверяет, что тег `vX.Y.Z` совпадает с `version` в `package.json`.
2. Прогоняет typecheck + test + build.
3. Публикует в GitHub Packages под scope из `package.json`.

`NPM_TOKEN` не нужен — используется встроенный `GITHUB_TOKEN` с
`packages: write`.

### Подготовка к первому релизу

1. Scope `@bx-shef` уже выставлен в `package.json` и в `release.yml` —
   при форке поменяйте на свой.
2. `repository.url` в `package.json` указывает на
   `https://github.com/bx-shef/claude-bitrix-orchestrator.git`.
3. Settings → Actions → General → "Read and write permissions".

### Как сделать релиз

```bash
npm version patch          # или minor | major
git push --follow-tags
# GitHub: Releases → Draft a new release → выбрать тег → Publish release
```

### Локальная проверка перед публикацией

```bash
npm ci
npm run typecheck
npm test
npm run build
npm pack --dry-run         # что попадёт в тарбол
```

## Тесты

Юнит-тесты на встроенном `node:test` через `tsx`:

```bash
npm test
```

Покрыто:

- `ComplexityEstimator` — score возвращает story points как есть, `0 ≠ null`.
- `TaskSelector` — двухуровневая сортировка, поведение `null`-сложности.
- `ProcessManager` — корректность acquire/release.
- `resolveTaskTimeoutMs` — приоритет источников таймаута.
- `TempCleaner` — удаление по mtime.
- `sanitizeFilename` — path traversal, метасимволы, граничные случаи.

## Параметры (.env)

| Переменная | Назначение |
|---|---|
| `BITRIX_WEBHOOK_URL` | URL входящего webhook (с `/` на конце) |
| `GROUP_ID` | Фильтр по группе. Пусто = любая |
| `RESPONSIBLE_ID` | Фильтр по ответственному. Пусто = любой |
| `TASK_STATUS` | Статус «Ждёт выполнения» = `2` |
| `CHECK_INTERVAL_CRON` | Cron основного тика. По умолчанию `*/5 * * * *` |
| `CLEANUP_CRON` | Cron чистки tempDir. По умолчанию `0 3 * * *` |
| `CLAUDE_CLI` | Команда CLI (по умолчанию `claude`) |
| `TOKEN_THRESHOLD_HIGH` | Порог «много токенов». По умолчанию 70 |
| `TOKEN_THRESHOLD_LOW` | Порог «мало токенов». По умолчанию 40 |
| `CLAUDE_RUN_TIMEOUT_MS` | Опциональный fallback-таймаут |
| `CLAUDE_ALLOWED_TOOLS` | Whitelist инструментов claude (через запятую). Пусто = без ограничений |
| `CLAUDE_DISALLOWED_TOOLS` | Blacklist инструментов claude |
| `CLAUDE_SYSTEM_PROMPT_APPEND` | Текст к системному промпту. Пусто = отключить дефолтный safety-prompt |
| `EASY_TASK_LIMIT` | Сколько задач за тик в среднем режиме. По умолчанию 3 |
| `TEMP_DIR` | Папка под вложения. По умолчанию `./tmp/tasks` |
| `TEMP_RETENTION_DAYS` | Сколько дней хранить папки задач. По умолчанию 7 |
| `STORY_POINTS_FIELD` | Имя поля Bitrix со story points. **TODO** |
| `LOG_LEVEL` | `debug` / `info` / `warn` / `error` |

## TODO к подтверждению

- **`STORY_POINTS_FIELD`** — точное имя штатного поля Bitrix24 (НЕ UF-поле).
  Текущий дефолт `STORY_POINTS` — placeholder. После подтверждения:
  1. поменяйте дефолт в `src/config/Config.ts`,
  2. упростите `mapTask()` в `src/bitrix/TaskRepository.ts` — оставьте только
     один ключ вместо `pick(envName, camelCaseName)`.

  `grep -rn "@todo" src/` найдёт все места.

- **`tasks.task.result.add`** — на современных порталах есть нативный метод
  пометки комментария как «итог». Пока используем текстовый префикс `[RESULT]`.
  См. `@todo` в `src/bitrix/ChatRepository.ts` (`addResultMessage`) — заменить
  одной правкой, когда подтвердят наличие метода на портале.

## Тонкие моменты

### Логирование Bitrix-запросов

`Bitrix24Client.call`/`callList` логируют каждый REST-вызов на уровне `info`:

```
→ tasks.task.list {"filter":{"STATUS":2},"select":[...]} (tasks.task.list-1714912345-1)
← tasks.task.list (tasks.task.list-1714912345-1) 142ms (tasks; tasks=3)
```

`→` — исходящий запрос с params (усечение длинных полей `select`),
`←` — успешный ответ с длительностью и сводкой по результату,
`✗` — ошибка с длительностью и причиной.

`TaskRepository.list` дополнительно печатает реальный фильтр и список
найденных id с приоритетом, story-points и датой создания — этого хватает,
чтобы понять, почему «бот не видит задачу»:

```
tasks.task.list filter={"STATUS":2,"GROUP_ID":42} select=[ID,TITLE,...]
tasks.task.list → 2 задач(и) [#101(p2,sp3,2026-05-04T10:00:00+03:00), #102(p1,sp1,2026-05-05T09:00:00+03:00)]
```

Если в фильтре пусто `GROUP_ID` / `RESPONSIBLE_ID` — Bitrix отдаст по
всему порталу. Если что-то указано — задача должна **точно** попасть под
этот фильтр, иначе её не будет в выдаче.

PII (заголовки/описания задач) в эти логи не попадает — параметры запросов
содержат только id и select. Для глубокого debug — `LOG_LEVEL=debug`.

### Файлы и Claude

Вложения скачиваются параллельно в `${TEMP_DIR}/<taskId>/`. Имена приводятся
через `sanitizeFilename` + проверка `path.resolve(dest).startsWith(taskFolder)`.

`claude -p` запускается с `cwd = taskFolder`, `--add-dir taskFolder` (доступ
через Read-tool) и абсолютными путями в промпте. Содержимое файлов claude
читает сам своими tools — для бинарных форматов (картинки, PDF) одного
описания мало, нужны нативные tools.

### Остаток токенов

У `claude` CLI нет машиночитаемой команды квоты. Спрашиваем у самой модели,
парсим первое число. Это компромисс — переопределите `TokenChecker`, если
есть точный источник. Fail-safe: на ошибках возвращается 100% → тик
пропускается.

### Передача длинного промпта

Через **stdin**. Известная проблема ([anthropic/claude-code#7263](https://github.com/anthropics/claude-code/issues/7263)):
при stdin >~7000 символов headless-режим иногда отвечает пустым stdout с
exit 0. Если ловите регулярно — обходы в комментариях `src/claude/ClaudeCli.ts`.

### Маркер «итог»

`[RESULT]` префикс. Рядом с `addResultMessage()` стоит `@todo` с заготовкой
под `tasks.task.result.add` — переключиться можно одной правкой.

### Пагинация задач

`tasks.task.list` берёт первую страницу (50 задач). Для оркестратора этого
с большим запасом хватает. Если стабильно сотни задач в `Ждёт выполнения` —
переключитесь на `actions.v2.fetchList` в `Bitrix24Client`.

### Параллелизм задач

Внутри тика задачи выполняются последовательно. Параллельные тики друг друга
не перекрывают (флаг `busy` в `Scheduler`). ProcessManager в памяти процесса —
для многоинстансовой работы потребуется Redis-lock.
