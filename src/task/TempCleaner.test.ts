import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { TempCleaner } from './TempCleaner.js';
import { Logger } from '../utils/Logger.js';

const silent = (): Logger => new Logger('test', 'error');

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * ONE_DAY_MS;

describe('TempCleaner', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'temp-cleaner-test-'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  test('удаляет директории старше maxAge, оставляет свежие', async () => {
    const oldDir = path.join(tempDir, 'old-task');
    const newDir = path.join(tempDir, 'new-task');
    await fs.mkdir(oldDir);
    await fs.mkdir(newDir);
    await fs.writeFile(path.join(oldDir, 'file.txt'), 'old');
    await fs.writeFile(path.join(newDir, 'file.txt'), 'new');

    // подделываем mtime: oldDir был неделю назад
    const longAgo = new Date(Date.now() - 10 * ONE_DAY_MS);
    await fs.utimes(oldDir, longAgo, longAgo);

    const cleaner = new TempCleaner(tempDir, SEVEN_DAYS_MS, silent());
    const report = await cleaner.clean();

    assert.equal(report.deleted, 1);
    assert.equal(report.kept, 1);
    assert.equal(report.errors, 0);

    const remaining = await fs.readdir(tempDir);
    assert.deepEqual(remaining, ['new-task']);
  });

  test('игнорирует файлы в корне tempDir (только директории)', async () => {
    await fs.writeFile(path.join(tempDir, 'somefile.log'), 'data');

    const cleaner = new TempCleaner(tempDir, 1, silent());
    const report = await cleaner.clean();

    assert.equal(report.deleted, 0);
    assert.equal(report.scanned, 0); // файлы не считаем

    const remaining = await fs.readdir(tempDir);
    assert.deepEqual(remaining, ['somefile.log']);
  });

  test('не падает если tempDir не существует', async () => {
    const missing = path.join(tempDir, 'doesnt-exist');
    const cleaner = new TempCleaner(missing, 1, silent());
    const report = await cleaner.clean();
    assert.deepEqual(report, { scanned: 0, deleted: 0, kept: 0, errors: 0 });
  });

  test('пустая папка → пустой отчёт', async () => {
    const cleaner = new TempCleaner(tempDir, SEVEN_DAYS_MS, silent());
    const report = await cleaner.clean();
    assert.deepEqual(report, { scanned: 0, deleted: 0, kept: 0, errors: 0 });
  });

  test('параметр now позволяет детерминированно тестировать возраст', async () => {
    const dir = path.join(tempDir, 'task');
    await fs.mkdir(dir);
    // зафиксируем mtime
    const fixedTime = new Date('2024-01-01T00:00:00Z');
    await fs.utimes(dir, fixedTime, fixedTime);

    const cleaner = new TempCleaner(tempDir, SEVEN_DAYS_MS, silent());

    // через 3 дня — не удаляем
    const r1 = await cleaner.clean(fixedTime.getTime() + 3 * ONE_DAY_MS);
    assert.equal(r1.deleted, 0);
    assert.equal(r1.kept, 1);

    // через 10 дней — удаляем
    const r2 = await cleaner.clean(fixedTime.getTime() + 10 * ONE_DAY_MS);
    assert.equal(r2.deleted, 1);
    assert.equal(r2.kept, 0);
  });
});
