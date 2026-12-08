// Lints the app (src) and the scripts of its web version (web). packages/mdsmirror has its own eslint.config.mjs.
import js from '@eslint/js';
import { SourceCode } from 'eslint';
import tsPlugin from '@typescript-eslint/eslint-plugin';
import importPlugin from 'eslint-plugin-import';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';

// eslint-plugin-import 2.32 calls SourceCode methods ESLint 10 removed when it
// reports import/order: without them the whole lint run crashes
for (const [name, method] of [['getTokenOrCommentBefore', 'getTokenBefore'], ['getTokenOrCommentAfter', 'getTokenAfter']]) {
  SourceCode.prototype[name] ??= function (node, skip) {
    return this[method](node, { includeComments: true, skip });
  };
}

export default [
  { ignores: ['packages/', 'dist/', 'dist-web/', 'build/', 'src-tauri/', 'web/public/'] },
  {
    files: ['src/**/*.{ts,tsx}'],
    ...js.configs.recommended,
  },
  // the CORS proxy (Node, a Cloudflare Worker) and the build helpers
  {
    files: ['web/**/*.mjs'],
    ...js.configs.recommended,
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: Object.fromEntries(
        [
          'console', 'process', 'Buffer', 'URL', 'URLSearchParams', 'fetch', 'Request', 'Response', 'Headers',
          'AbortController', 'AbortSignal', 'TextEncoder', 'TextDecoder', 'ReadableStream', 'setTimeout',
          'clearTimeout', 'structuredClone', 'crypto',
        ].map((name) => [name, 'readonly']),
      ),
    },
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ...react.configs.flat.recommended,
  },
  ...tsPlugin.configs['flat/recommended'].map((config) => ({ files: ['src/**/*.{ts,tsx}'], ...config })),
  {
    files: ['src/**/*.{ts,tsx}'],
    ...reactHooks.configs.flat.recommended,
  },
  ...[importPlugin.flatConfigs.errors, importPlugin.flatConfigs.warnings, importPlugin.flatConfigs.typescript].map(
    (config) => ({ files: ['src/**/*.{ts,tsx}'], ...config }),
  ),
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2021,
      sourceType: 'module',
      parserOptions: {
        ecmaFeatures: {
          jsx: true,
        },
      },
    },
    rules: {
      'react/react-in-jsx-scope': 'off',
      'react-hooks/immutability': 'off',
      'react-hooks/refs': 'off',
      'react-hooks/set-state-in-effect': 'off',
      '@typescript-eslint/explicit-module-boundary-types': 'off',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none', ignoreRestSiblings: true },
      ],
      'import/no-named-as-default': 'off',
      'import/order': [
        'error',
        {
          groups: ['builtin', 'external', 'internal', 'parent', 'sibling', 'index'],
        },
      ],
    },
    settings: {
      react: {
        // "detect" calls context.getFilename(), which eslint 10 removed
        version: '19.3',
      },
      'import/resolver': {
        typescript: {
          project: './tsconfig.json',
        },
        node: {
          extensions: ['.js', '.jsx', '.ts', '.tsx'],
          moduleDirectory: ['node_modules', 'src'],
        },
      },
    },
  },
];
