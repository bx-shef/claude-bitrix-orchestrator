// Flat-config (ESLint v9+).
// Tooling:
//   - @eslint/js                      базовые JS-правила;
//   - typescript-eslint               TypeScript-aware парсер + правила;
//   - @stylistic/eslint-plugin        форматирование (заменяет Prettier).
//
// Где НЕ линтуем: dist/, node_modules/, tmp/, отчёты coverage.
// Тесты лежат рядом с исходниками (*.test.ts) — линтуются теми же правилами.

import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import stylistic from '@stylistic/eslint-plugin';
import globals from 'globals';

export default tseslint.config(
  {
    ignores: ['dist/**', 'node_modules/**', 'tmp/**', 'coverage/**', '*.config.mjs'],
  },

  js.configs.recommended,
  ...tseslint.configs.recommended,

  // Стилистика. Prettier не используется — правила здесь.
  stylistic.configs.customize({
    indent: 2,
    quotes: 'single',
    semi: true,
    jsx: false,
    braceStyle: '1tbs',
    arrowParens: true,
    blockSpacing: true,
    quoteProps: 'as-needed',
    commaDangle: 'always-multiline',
  }),

  {
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: {
        ...globals.node,
      },
    },
    rules: {
      // Явный any запрещаем в наших файлах, но даём ослабление в фасадах SDK
      // (Bitrix24Client отдаёт unknown, в отдельных местах нужен any для совместимости).
      '@typescript-eslint/no-explicit-any': 'warn',

      // Неиспользуемое — error, кроме параметров с префиксом '_'.
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],

      // Чистая ловушка: пустой catch без объяснения.
      'no-empty': ['error', { allowEmptyCatch: false }],

      // Никаких console.* в коде — у нас Logger. Дозволяем в bin/ и тестах.
      'no-console': 'warn',

      // Длина строки — мягко: 100 для кода, не ругаемся на комменты с URL.
      '@stylistic/max-len': ['warn', { code: 100, ignoreUrls: true, ignoreStrings: true, ignoreTemplateLiterals: true, ignoreComments: true }],
    },
  },

  // bin/ — обёртки запуска, console-output это их работа.
  {
    files: ['bin/**/*.{js,mjs,cjs}'],
    rules: {
      'no-console': 'off',
    },
  },

  // index.ts использует console.error на фатальных ошибках старта,
  // когда логгер ещё не построен.
  {
    files: ['src/index.ts'],
    rules: {
      'no-console': 'off',
    },
  },

  // Тесты — снимаем требования к именам и ослабляем any.
  {
    files: ['**/*.test.ts'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
);
