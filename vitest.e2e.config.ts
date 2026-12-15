import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['e2e/*.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 120_000,
    fileParallelism: false,
    isolate: false,
    pool: 'forks',
    maxWorkers: 1,
    reporters: ['default', 'json', 'html'],
    outputFile: {
      json: '.vitest/report.json',
    },
  },
});
