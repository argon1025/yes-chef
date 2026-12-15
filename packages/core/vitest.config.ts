import { configDefaults, defineConfig } from 'vitest/config';

// Avoid kill EPERM errors during fork worker termination on macOS while maintaining file-level isolation.
export default defineConfig({
  test: {
    pool: 'threads',
    // Include Telegram contract testing only when a temporary installation path is specified.
    exclude: process.env.YES_CHEF_TEST_PLUGINS
      ? configDefaults.exclude
      : [...configDefaults.exclude, 'src/plugins/telegram-plugin.test.ts'],
  },
});
