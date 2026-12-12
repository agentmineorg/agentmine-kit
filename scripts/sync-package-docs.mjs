#!/usr/bin/env node
/**
 * Layer-1 ($0) Documentation Synchronizer:
 * Inspects every package in `packages/*`, imports its live exports, reads its verified
 * `examples/basic.mjs`, counts LOC & tests, and writes a clean, drift-free `README.md`
 * in every single package directory.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PACKAGES_DIR = path.resolve(__dirname, '../packages');

function countLinesInDir(dir, extFilter) {
  if (!fs.existsSync(dir)) return { files: 0, lines: 0 };
  let files = 0;
  let lines = 0;
  for (const name of fs.readdirSync(dir)) {
    const fp = path.join(dir, name);
    const st = fs.statSync(fp);
    if (st.isDirectory()) {
      const sub = countLinesInDir(fp, extFilter);
      files += sub.files;
      lines += sub.lines;
    } else if (extFilter(name)) {
      files += 1;
      lines += fs.readFileSync(fp, 'utf8').split('\n').length;
    }
  }
  return { files, lines };
}

const pkgs = fs.readdirSync(PACKAGES_DIR).filter((d) => fs.statSync(path.join(PACKAGES_DIR, d)).isDirectory()).sort();

for (const pkg of pkgs) {
  const pkgDir = path.join(PACKAGES_DIR, pkg);
  const pkgJson = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
  const entry = pkgJson.main || './src/index.mjs';
  const entryPath = path.resolve(pkgDir, entry);
  const mod = await import(pathToFileURL(entryPath).href);
  const exportsList = Object.keys(mod).sort();

  const srcStats = countLinesInDir(path.join(pkgDir, 'src'), (n) => /\.(mjs|js|css|html)$/.test(n));
  const testStats = countLinesInDir(path.join(pkgDir, 'test'), (n) => /\.test\.mjs$/.test(n));
  const examplePath = path.join(pkgDir, 'examples', 'basic.mjs');
  const exampleCode = fs.existsSync(examplePath)
    ? fs.readFileSync(examplePath, 'utf8').replaceAll("'../src/index.mjs'", `'${pkgJson.name}'`).trim()
    : '';

  const exportRows = exportsList.map((sym) => {
    const val = mod[sym];
    const kind = typeof val === 'function'
      ? (/^[A-Z]/.test(sym) ? 'class / constructor' : 'function')
      : Array.isArray(val)
        ? 'array constant'
        : val instanceof RegExp
          ? 'RegExp'
          : typeof val === 'object' && val !== null
            ? 'object constant'
            : typeof val;
    return `| \`${sym}\` | ${kind} |`;
  });

  const md = [
    `# ${pkgJson.name}`,
    '',
    `> ${pkgJson.description || 'Zero-dependency Layer-1 ($0) AgentMine package.'}`,
    '',
    `- **Layer:** \`L1 ($0 tokens)\` · **Zero external runtime dependencies**`,
    `- **Source:** ${srcStats.files} file(s), ${srcStats.lines} LOC · **Tests:** ${testStats.files} test suite(s), ${testStats.lines} LOC`,
    `- **Entry:** \`${entry}\``,
    '',
    '## Quick Start (Runnable Example)',
    '',
    'Run directly from this package directory:',
    '',
    '```bash',
    `node packages/${pkg}/examples/basic.mjs`,
    '```',
    '',
    '```js',
    exampleCode,
    '```',
    '',
    `## Exported API (${exportsList.length})`,
    '',
    '| Export | Type |',
    '|---|---|',
    ...exportRows,
    '',
    '## Testing',
    '',
    '```bash',
    `node --test packages/${pkg}/test/*.test.mjs`,
    '```',
    '',
  ].join('\n');

  fs.writeFileSync(path.join(pkgDir, 'README.md'), md);
}

console.log(`Synced README.md for all ${pkgs.length} packages.`);
