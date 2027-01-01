import { svelte, vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  root: import.meta.dirname,
  base: './',
  resolve: {
    alias: {
      '#lib': path.resolve(import.meta.dirname, '../src/lib'),
      '$app/env': path.resolve(import.meta.dirname, './src/shims/app-env.ts'),
      '$app/navigation': path.resolve(import.meta.dirname, './src/shims/app-navigation.ts'),
      '$app/state': path.resolve(import.meta.dirname, './src/shims/app-state.ts'),
    },
  },
  plugins: [
    tailwindcss(),
    svelte({
      preprocess: vitePreprocess(),
      onwarn(warning, handler) {
        if (warning.code === 'state_referenced_locally') {
          return;
        }
        handler(warning);
      },
    }),
  ],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
  },
  server: {
    host: '127.0.0.1',
    port: 4178,
  },
  preview: {
    host: '127.0.0.1',
    port: 4179,
  },
});
