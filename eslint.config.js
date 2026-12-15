import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// Report prohibited imports in the editor. test/architecture.test.js also checks type imports and re-exports.
const noImport = (folders, message) => ({
  regex: `\\.\\./(${folders.join('|')})(/|$)`,
  message,
  allowTypeImports: true,
});

const restrict = (...patterns) => ({
  '@typescript-eslint/no-restricted-imports': ['error', { patterns }],
});

const noElectron = {
  group: ['electron', 'electron/*'],
  message: 'Core must not depend on Electron. Desktop provides OS integration.',
};

export default tseslint.config(
  { ignores: ['**/dist/**', '**/release/**', '**/node_modules/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: [
      'packages/{core,cli,desktop}/**/*.ts',
      '**/vite.config.ts',
      '*.js',
      'packages/core/plugins/**/*.js',
    ],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['packages/view/src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  {
    files: ['packages/core/src/**/*.ts'],
    rules: restrict(noElectron),
  },
  {
    files: ['packages/core/src/engine/**/*.ts'],
    rules: restrict(
      noElectron,
      noImport(['http'], 'The engine must not depend on HTTP.'),
    ),
  },
  {
    files: [
      'packages/core/src/{nodes,triggers,agents,a2ui,plugins,profiles,workflow,prompts,config,system}/**/*.ts',
    ],
    rules: restrict(
      noElectron,
      noImport(
        ['http', 'engine'],
        'This layer cannot call the engine or HTTP handlers.',
      ),
    ),
  },
  {
    files: ['packages/core/src/store/**/*.ts'],
    rules: restrict(
      noElectron,
      noImport(
        [
          'http',
          'engine',
          'nodes',
          'triggers',
          'agents',
          'a2ui',
          'plugins',
          'profiles',
        ],
        'The store cannot call higher layers.',
      ),
    ),
  },
  {
    files: ['packages/core/src/http/**/*.ts'],
    rules: restrict(
      noElectron,
      noImport(
        [
          'nodes',
          'triggers',
          'agents',
          'a2ui',
          'plugins',
          'profiles',
          'store',
          'workflow',
          'prompts',
          'system',
          'config',
        ],
        'HTTP handlers must call the engine only.',
      ),
    ),
  },
  {
    files: ['packages/{view,cli}/**/*.{ts,tsx}'],
    rules: restrict({
      group: ['@yes-chef/core', '@yes-chef/core/*'],
      message:
        'View and CLI access Core over HTTP. Only type imports are allowed.',
      allowTypeImports: true,
    }),
  },
);
