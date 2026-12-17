// Bundles the Electron main process and preload script into build/electron/*.cjs
import { build } from 'esbuild';

await build({
  entryPoints: ['electron/main.ts', 'electron/preload.ts'],
  outdir: 'build/electron',
  outExtension: { '.js': '.cjs' },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron', 'node:*'],
  sourcemap: false,
  logLevel: 'info',
});
