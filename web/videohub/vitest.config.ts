import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  root: import.meta.dirname,
  resolve: {
    alias: {
      '#lib': path.resolve(import.meta.dirname, '../src/lib'),
      '$app/env': path.resolve(import.meta.dirname, './src/shims/app-env.ts'),
      '$app/navigation': path.resolve(import.meta.dirname, './src/shims/app-navigation.ts'),
      '$app/state': path.resolve(import.meta.dirname, './src/shims/app-state.ts'),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.spec.ts'],
  },
});
