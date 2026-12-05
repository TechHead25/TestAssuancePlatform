import { defineConfig } from 'vitest/config';

// Full-stack E2E against a running deployment (see tests/e2e/full-stack.e2e.js).
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/e2e/**/*.e2e.js'],
    testTimeout: 660_000,
    hookTimeout: 60_000,
    fileParallelism: false,
    sequence: { concurrent: false },
  },
});
