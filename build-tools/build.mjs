import esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const extRoot = path.resolve(here, '../extension');

await esbuild.build({
  entryPoints: { index: path.join(extRoot, 'src/index.ts') },
  entryNames: '[name]',
  bundle: true,
  minify: false,
  outdir: path.join(extRoot, 'dist'),
  platform: 'browser',
  format: 'iife',
  globalName: 'edaEsbuildExportName',
  treeShaking: true,
  ignoreAnnotations: true,
  external: [],
  logLevel: 'info',
});
console.log('built ->', path.join(extRoot, 'dist/index.js'));