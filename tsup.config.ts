import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'tsup';

export default defineConfig([
  {
    entry: {
      index: 'src/index.ts',
      noop: 'src/noop.ts',
      'plugins/network': 'src/plugins/network.ts',
      'plugins/storage': 'src/plugins/storage.ts',
      'plugins/inspector/index': 'src/plugins/inspector/index.ts',
    },
    format: ['esm', 'cjs'],
    dts: true,
    sourcemap: true,
    clean: true,
    splitting: true,
    treeshake: true,
    external: ['react', 'react-native', 'ws'],
    target: 'es2022',
  },
  {
    entry: {
      'cli/index': 'src/cli/index.ts',
    },
    format: ['cjs'],
    dts: false,
    sourcemap: true,
    clean: false,
    target: 'node18',
    platform: 'node',
    external: ['ws'],
    banner: {
      js: '#!/usr/bin/env node',
    },
    onSuccess: async () => {
      const sourceDir = resolve('src/dashboard');
      const targetDir = resolve('dist/dashboard');
      if (existsSync(sourceDir)) {
        mkdirSync(targetDir, { recursive: true });
        cpSync(sourceDir, targetDir, { recursive: true });
      }
    },
  },
]);
