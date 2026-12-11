import { build } from 'esbuild';

// One self-contained bundle per entry, so the production image needs no node_modules.
// PGlite is only for local development and tests; it is loaded lazily and left out.
await build({
  entryPoints: ['src/index.ts', 'src/cli.ts'],
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  // Dynamic imports become their own chunks, so PGlite is only loaded when DATABASE_URL asks for it.
  splitting: true,
  chunkNames: 'chunks/[name]-[hash]',
  external: ['@electric-sql/pglite', 'bufferutil', 'utf-8-validate'],
  banner: {
    js: [
      "import { createRequire as __mgCreateRequire } from 'node:module';",
      "import { fileURLToPath as __mgFileURLToPath } from 'node:url';",
      "import { dirname as __mgDirname } from 'node:path';",
      'const require = __mgCreateRequire(import.meta.url);',
      'const __filename = __mgFileURLToPath(import.meta.url);',
      'const __dirname = __mgDirname(__filename);',
    ].join('\n'),
  },
  logLevel: 'info',
});
