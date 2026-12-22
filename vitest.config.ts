import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: ['packages/core', 'packages/client', 'packages/table-tamer', 'packages/desktop'],
  },
});
