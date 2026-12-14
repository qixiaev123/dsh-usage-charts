/**
 * Runner for the offline render smoke test (development only).
 *
 * 1. bundles `scripts/fixture.ts` and writes `{ reports }` computed from the real
 *    session logs;
 * 2. bundles `scripts/render-smoke.tsx` (React external) and renders every
 *    report through the dashboard leaf components with ReactDOMServer.
 */
import { build } from 'esbuild';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outDir = path.join(root, '.dev');
await mkdir(outDir, { recursive: true });

async function bundle(entry, outfile, external, format = 'esm') {
  await build({
    absWorkingDir: root,
    entryPoints: [entry],
    outfile,
    bundle: true,
    platform: 'node',
    format,
    target: 'node22',
    jsx: 'automatic',
    sourcemap: false,
    logLevel: 'warning',
    external,
  });
}

const fixtureEntry = path.join(outDir, 'fixture.mjs');
await bundle('scripts/fixture.ts', fixtureEntry, []);
const fixtureModule = await import(pathToFileURL(fixtureEntry).href);
const fixture = await fixtureModule.buildFixture();
const fixtureFile = path.join(outDir, 'fixture.json');
await writeFile(fixtureFile, JSON.stringify(fixture), 'utf8');
console.log(`fixture written: ${fixtureFile} (${Object.keys(fixture.reports).length} reports)`);

const smokeEntry = path.join(outDir, 'render-smoke.mjs');
await bundle('scripts/render-smoke.tsx', smokeEntry, ['react', 'react/jsx-runtime', 'react-dom/server']);
const smokeModule = await import(pathToFileURL(smokeEntry).href);
smokeModule.main(fixture);
