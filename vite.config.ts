import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative paths: the same build works on GitHub Pages and inside the Android app.
  base: './',
  worker: { format: 'es' },
  test: { include: ['tests/**/*.test.ts'] },
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
});
