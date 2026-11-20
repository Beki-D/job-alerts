import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    setupFiles: ['src/config/test-db.ts'],
    globalSetup: ['src/config/test-schema-setup.ts'],
    include: ['src/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
  },
  // Nest's DI needs emitted decorator metadata, which esbuild does not produce.
  plugins: [swc.vite({ module: { type: 'es6' } })],
});
