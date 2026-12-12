import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { serveMediaWithRange, createRateLimiter } from '../src/index.mjs';

test('serveMediaWithRange handles RFC 9110 suffix byte ranges (bytes=-N) and invalid ranges', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-srv-'));
  const fp = path.join(dir, 'sample.txt');
  fs.writeFileSync(fp, '0123456789'); // 10 bytes
  try {
    const capture = (range) =>
      new Promise((resolve) => {
        let status = 0;
        let headers = {};
        const chunks = [];
        const res = {
          writeHead(s, h = {}) {
            status = s;
            headers = h;
          },
          write(c) {
            chunks.push(Buffer.from(c));
          },
          end(c) {
            if (c) chunks.push(Buffer.from(c));
            resolve({ status, headers, body: Buffer.concat(chunks).toString('utf8') });
          },
          on() {},
          once() {},
          emit() {},
          removeListener() {},
        };
        serveMediaWithRange({ headers: { range } }, res, fp);
      });

    const suffix = await capture('bytes=-4');
    assert.equal(suffix.status, 206);
    assert.equal(suffix.headers['Content-Range'], 'bytes 6-9/10');
    assert.equal(suffix.body, '6789');

    const bad = await capture('bytes=50-60');
    assert.equal(bad.status, 416);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('createRateLimiter prunes expired buckets when maxKeys is exceeded', () => {
  const rl = createRateLimiter({ limit: 2, windowMs: 100, maxKeys: 5 });
  for (let i = 0; i < 12; i += 1) {
    rl.check(`client-${i}`, 1_000 + i * 50);
  }
  const res = rl.check('fresh', 5_000);
  assert.equal(res.allowed, true);
  assert.equal(res.remaining, 1);
});
