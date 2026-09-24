import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    testTimeout: 20_000,
    /**
     * Test files run one at a time.
     *
     * The integration suites share a single database and each truncates it
     * between tests, so running two files at once has them deleting each
     * other's fixtures — which shows up as tests that pass alone and fail
     * together.
     */
    fileParallelism: false,
  },
});
