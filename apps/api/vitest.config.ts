import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // Loaded before any module reads `env`, which exits the process on failure.
    setupFiles: ['src/__tests__/setup.ts'],
    restoreMocks: true,
  },
});
