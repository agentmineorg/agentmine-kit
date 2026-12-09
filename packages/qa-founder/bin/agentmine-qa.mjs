#!/usr/bin/env node
import { auditLiveApp } from '../src/index.mjs';

function parseArgs(argv) {
  const opts = { urls: [], viewport: '390x844', waitMs: 900 };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--url' && argv[i + 1]) {
      opts.urls.push(argv[++i]);
    } else if (a === '--viewport' && argv[i + 1]) {
      opts.viewport = argv[++i];
    } else if (a === '--wait' && argv[i + 1]) {
      opts.waitMs = Number(argv[++i]) || 900;
    } else if (/^https?:\/\//i.test(a)) {
      opts.urls.push(a);
    }
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.urls.length === 0) {
    console.error('Usage: agentmine-qa --url https://your-app.example [--url ...] [--viewport 390x844]');
    process.exit(2);
  }
  const reports = [];
  for (const url of opts.urls) {
    reports.push(await auditLiveApp({ url, viewport: opts.viewport, waitMs: opts.waitMs }));
  }
  const allOk = reports.every((r) => r.ok);
  console.log(JSON.stringify(reports.length === 1 ? reports[0] : { ok: allOk, reports }, null, 2));
  if (!allOk) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
