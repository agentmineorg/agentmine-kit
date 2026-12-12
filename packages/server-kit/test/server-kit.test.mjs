import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildLlmsTxt,
  buildSkillMarkdown,
  createRateLimiter,
  createSseEventBus,
  createSwrCache,
  parseUiCookie,
  renderVersionedHtmlString,
  resolveSafeSubpath,
} from '../src/index.mjs';

test('server-kit resolves safe subpaths, parses am_ui cookie, and hashes local assets', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-srv-'));
  try {
    const cssPath = path.join(dir, 'styles.css');
    fs.writeFileSync(cssPath, 'body { color: red; }');

    assert.equal(resolveSafeSubpath(dir, 'styles.css'), cssPath);
    assert.equal(resolveSafeSubpath(dir, '../etc/passwd'), null);

    const ui = parseUiCookie('foo=1; am_ui=light%7Cgoogle%7Cleft');
    assert.deepEqual(ui, { theme: 'light', skin: 'google', hand: 'left' });

    const html = '<html lang="en" data-skin="x" data-theme="dark" data-hand="right"><link href="/styles.css"></html>';
    const rendered = renderVersionedHtmlString(html, {
      cookieHeader: 'am_ui=light%7Cgoogle%7Cleft',
      assetFileMap: { '/styles.css': cssPath },
    });
    assert.match(rendered, /data-skin="google" data-theme="light" data-hand="left"/);
    assert.match(rendered, /\/styles\.css\?v=[a-f0-9]{8}/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('server-kit SSE bus, SWR cache, rate limiter, and agent discovery docs work cleanly', async () => {
  const bus = createSseEventBus({ heartbeatMs: 0 });
  const written = [];
  const fakeRes = {
    writeHead() {},
    write(chunk) {
      written.push(chunk);
    },
    end() {},
  };
  const cleanup = bus.subscribe('owner:founder', null, fakeRes);
  assert.equal(bus.clientCount('owner:founder'), 1);
  assert.equal(bus.emit('owner:founder', 'item_created', { id: '1' }), 1);
  assert.ok(written.some((w) => w.includes('event: item_created')));
  cleanup();
  assert.equal(bus.clientCount('owner:founder'), 0);

  let loads = 0;
  const swr = createSwrCache({ ttlMs: 5000, staleMs: 10000 });
  const v1 = await swr.get('k', async () => ++loads);
  const v2 = await swr.get('k', async () => ++loads);
  assert.equal(v1, 1);
  assert.equal(v2, 1);

  const rl = createRateLimiter({ limit: 2, windowMs: 10_000 });
  assert.equal(rl.check('ip1').allowed, true);
  assert.equal(rl.check('ip1').allowed, true);
  assert.equal(rl.check('ip1').allowed, false);

  const llms = buildLlmsTxt({ title: 'Demo', endpoints: [{ method: 'GET', path: '/api/health', summary: 'Health' }] });
  assert.match(llms, /# Demo/);
  assert.match(llms, /\/api\/health/);
  const skill = buildSkillMarkdown({ slug: 'demo', title: 'Demo', endpoints: [{ method: 'GET', path: '/api/health' }] });
  assert.match(skill, /name: demo/);
});
