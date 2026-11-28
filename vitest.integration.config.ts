import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  build: {
    target: 'es2020',
  },
  worker: {
    format: 'es',
  },
  test: {
    include: ['tests-node/**/*.test.ts'],
    environment: 'jsdom',
    setupFiles: ['./tests-node/setup.ts'],
    pool: 'threads',
    testTimeout: 30000,
  },
});
