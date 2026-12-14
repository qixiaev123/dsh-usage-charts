/**
 * Development runner for dsh-usage-charts (not shipped).
 *
 * Bundles `scripts/dev-cli.ts` with the project's esbuild and executes it, so
 * the Host code can be validated against real session logs without installing
 * the plugin into a profile.
 *
 * Usage:
 *   node scripts/dev-report.mjs            # print every window × dimension
 *   node scripts/dev-report.mjs --assert   # plus aggregation invariants
 */
import { build } from 'esbuild';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outDir = path.join(root, '.dev');
const outfile = path.join(outDir, 'dev-cli.mjs');

await mkdir(outDir, { recursive: true });
await build({
  absWorkingDir: root,
  entryPoints: ['scripts/dev-cli.ts'],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: false,
  logLevel: 'warning',
  external: ['esbuild'],
});

const module = await import(pathToFileURL(outfile).href);
await module.main(process.argv.slice(2));
