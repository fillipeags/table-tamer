import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { name: 'desktop', environment: 'jsdom', setupFiles: ['src/__tests__/setup.ts'] },
});
