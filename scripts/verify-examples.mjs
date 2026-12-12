#!/usr/bin/env node
/**
 * Executes every package's `examples/basic.mjs` in an isolated subprocess
 * to guarantee 100% of documented code examples actually run cleanly at $0 tokens.
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PACKAGES_DIR = path.resolve(__dirname, '../packages');

const pkgs = fs.readdirSync(PACKAGES_DIR).filter((d) => fs.statSync(path.join(PACKAGES_DIR, d)).isDirectory()).sort();
let passed = 0;
let failed = 0;

for (const pkg of pkgs) {
  const exPath = path.join(PACKAGES_DIR, pkg, 'examples', 'basic.mjs');
  if (!fs.existsSync(exPath)) {
    console.error(`FAIL ${pkg}: missing examples/basic.mjs`);
    failed += 1;
    continue;
  }
  const t0 = performance.now();
  const proc = spawnSync(process.execPath, [exPath], {
    cwd: path.join(PACKAGES_DIR, pkg),
    encoding: 'utf8',
    timeout: 15_000,
  });
  const ms = Math.round(performance.now() - t0);
  if (proc.status !== 0) {
    console.error(`FAIL ${pkg} (${ms}ms):\n${proc.stderr || proc.stdout}`);
    failed += 1;
  } else {
    console.log(`PASS ${pkg} (${ms}ms)`);
    passed += 1;
  }
}

console.log(`\nExamples verified: ${passed}/${pkgs.length} passed, ${failed} failed.`);
process.exit(failed > 0 ? 1 : 0);
