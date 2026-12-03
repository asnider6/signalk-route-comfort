// @ts-check
import { defineConfig } from 'eslint/config';
import { fileURLToPath } from 'node:url';
import tseslint from 'typescript-eslint';

const tsconfigRootDir = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig(
  { ignores: ['dist/', 'coverage/', 'public/app.js', 'node_modules/', '.*/'] },
  tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: { allowDefaultProject: ['eslint.config.mjs'] },
        tsconfigRootDir,
      },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
    },
  },
  {
    // The core stays pure: no Signal K, no I/O, no clock. Time is passed in.
    files: ['src/core/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['@signalk/*'], message: 'src/core must not depend on Signal K.' },
            { group: ['node:*', 'fs', 'fs/*', 'http', 'https', 'net', 'path'], message: 'src/core must not do I/O.' },
            { group: ['../sources/*', '../plugin/*', '../../sources/*', '../../plugin/*'], message: 'src/core must not import outer layers.' },
          ],
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']",
          message: 'src/core must not read the clock: pass time in as an argument.',
        },
        {
          selector: "NewExpression[callee.name='Date'][arguments.length=0]",
          message: 'src/core must not read the clock: pass time in as an argument.',
        },
      ],
      'no-restricted-globals': ['error', { name: 'fetch', message: 'src/core must not touch the network.' }],
    },
  },
);
