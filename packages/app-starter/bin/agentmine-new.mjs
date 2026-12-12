#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scaffoldFrameworkApp, scaffoldGoldenApp, slugifyAppName } from '../src/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const KIT_DIR = path.resolve(__dirname, '../../..');

function parseArgs(argv) {
  const out = { slug: '', title: '', port: 4320, dir: '', framework: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--title' && argv[i + 1]) out.title = argv[++i];
    else if (a === '--port' && argv[i + 1]) out.port = Number(argv[++i]) || 4320;
    else if (a === '--dir' && argv[i + 1]) out.dir = argv[++i];
    else if (a === '--framework') out.framework = true;
    else if (!a.startsWith('-') && !out.slug) out.slug = a;
  }
  return out;
}

const opts = parseArgs(process.argv.slice(2));
if (!opts.slug) {
  console.error('Usage: agentmine-new <app-slug> [--framework] [--title "App Name"] [--port 4320] [--dir /path/to/dir]');
  process.exit(2);
}
const slug = slugifyAppName(opts.slug);
const targetDir = opts.dir ? path.resolve(opts.dir) : path.resolve(KIT_DIR, '..', slug);
const res = opts.framework
  ? scaffoldFrameworkApp({ targetDir, slug, title: opts.title, port: opts.port, kitDir: KIT_DIR })
  : scaffoldGoldenApp({ targetDir, slug, title: opts.title, port: opts.port, kitDir: KIT_DIR });
console.log(`Scaffolded ${opts.framework ? 'minimal @agentmine/framework' : 'golden AgentMine'} app at ${res.targetDir} (${res.files.length} files).`);
console.log('Next: cd ' + res.targetDir + ' && git init && git config core.hooksPath .githooks && npm run qa:gate');
