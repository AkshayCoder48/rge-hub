#!/usr/bin/env node
/**
 * copy-ort-wasm.mjs
 *
 * Copies the onnxruntime-web runtime assets (WASM/JSEP binaries + the
 * bundled .mjs loader) from node_modules into public/onnx/ so the RIFE
 * engine (src/lib/rife.ts) can load them same-origin. Without this the
 * browser would pull multi-MB runtime binaries from a third-party CDN
 * (slower, and a hard dependency on jsdelivr uptime).
 *
 * The CDN path in rife.ts stays as a fallback only if this script has not
 * run (dev without the postinstall hook, pre-`npm run dev`).
 *
 * Run: npm run copy:ort   (also wired as a postinstall hook)
 */

import { cpSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');
const ortDist = join(root, 'node_modules', 'onnxruntime-web', 'dist');
const target = join(root, 'public', 'onnx');

if (!existsSync(ortDist)) {
  console.error('[copy-ort] onnxruntime-web dist not found — did npm install run?');
  process.exit(1);
}

mkdirSync(target, { recursive: true });

// Copy every runtime asset version present ( ort-wasm-*.wasm + ort.*.mjs )
// — onnxruntime-web resolves the exact filename it needs at runtime, and
// different builds request different suffixes (jsep/jspi/threaded).
const files = readdirSync(ortDist);
let copied = 0;
let bytes = 0;
for (const f of files) {
  if (f.startsWith('ort-wasm') && f.endsWith('.wasm')) {
    const src = join(ortDist, f);
    cpSync(src, join(target, f));
    copied++;
    bytes += statSync(src).size;
  } else if (/^ort(\.min)?\.mjs$/.test(f)) {
    const src = join(ortDist, f);
    cpSync(src, join(target, f));
    copied++;
    bytes += statSync(src).size;
  }
}
// The ESM build also imports `ort.wasm.min.js`-style companion files in
// some versions — copy any remaining tiny .mjs/.jsep assets wholesale.
for (const f of files) {
  if (f.endsWith('.mjs') && !readdirSync(target).includes(f)) {
    cpSync(join(ortDist, f), join(target, f));
    copied++;
  }
}

if (copied === 0) {
  console.error('[copy-ort] no WASM assets matched — check onnxruntime-web version');
  process.exit(1);
}
console.log(`[copy-ort] copied ${copied} file(s) (${(bytes / 1024 / 1024).toFixed(1)} MB) → public/onnx/`);
