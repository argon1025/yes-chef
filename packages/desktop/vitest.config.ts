import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Only inspect source code. Do not search through the entire release/ folder
    include: ['src/**/*.test.ts'],
  },
});
