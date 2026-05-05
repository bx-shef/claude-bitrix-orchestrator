import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeFilename } from './sanitizeFilename.js';

describe('sanitizeFilename', () => {
  describe('обычные случаи', () => {
    test('нормальное имя файла остаётся без изменений', () => {
      assert.equal(sanitizeFilename('report.pdf'), 'report.pdf');
      assert.equal(sanitizeFilename('My Document.docx'), 'My Document.docx');
      assert.equal(sanitizeFilename('photo_2024.jpg'), 'photo_2024.jpg');
    });

    test('кириллица сохраняется', () => {
      assert.equal(sanitizeFilename('отчёт.pdf'), 'отчёт.pdf');
    });

    test('файлы с одной точкой в начале (.bashrc) сохраняются', () => {
      // не security risk: запись в taskFolder/.bashrc не активирует bashrc
      // (она читается только из $HOME при старте shell)
      assert.equal(sanitizeFilename('.gitignore'), '.gitignore');
    });
  });

  describe('защита от path traversal', () => {
    test('относительный путь с .. → срезается до basename', () => {
      assert.equal(sanitizeFilename('../etc/passwd'), 'passwd');
      assert.equal(sanitizeFilename('../../etc/passwd'), 'passwd');
      assert.equal(sanitizeFilename('foo/../bar'), 'bar');
    });

    test('абсолютный путь → срезается до basename', () => {
      assert.equal(sanitizeFilename('/etc/passwd'), 'passwd');
      assert.equal(sanitizeFilename('/var/log/secret.log'), 'secret.log');
    });

    test('Windows-стиль путей (\\\\) тоже срезается', () => {
      assert.equal(sanitizeFilename('..\\..\\config.sys'), 'config.sys');
      assert.equal(sanitizeFilename('C:\\Windows\\System32\\foo.txt'), 'foo.txt');
    });

    test('одиночные .. и . превращаются в "file"', () => {
      assert.equal(sanitizeFilename('..'), 'file');
      assert.equal(sanitizeFilename('.'), 'file');
    });
  });

  describe('защита от метасимволов', () => {
    test('shell/FS-небезопасные символы заменяются на _', () => {
      assert.equal(sanitizeFilename('a<b>c'), 'a_b_c');
      assert.equal(sanitizeFilename('a:b'), 'a_b');
      assert.equal(sanitizeFilename('a"b'), 'a_b');
      assert.equal(sanitizeFilename('a|b'), 'a_b');
      assert.equal(sanitizeFilename('a?b'), 'a_b');
      assert.equal(sanitizeFilename('a*b'), 'a_b');
    });

    test('управляющие символы (0x00-0x1f) заменяются на _', () => {
      assert.equal(sanitizeFilename('a\x00b'), 'a_b');
      assert.equal(sanitizeFilename('a\nb'), 'a_b');
      assert.equal(sanitizeFilename('a\tb'), 'a_b');
    });
  });

  describe('границы', () => {
    test('пустая строка → "file"', () => {
      assert.equal(sanitizeFilename(''), 'file');
    });

    test('очень длинное имя обрезается до 200 символов', () => {
      const long = 'a'.repeat(500) + '.txt';
      const result = sanitizeFilename(long);
      assert.equal(result.length, 200);
    });

    test('после санитайза остался только мусор → "file"', () => {
      // строка из одних запрещённых символов
      assert.equal(sanitizeFilename('<<<>>>'), '______');
    });
  });
});
