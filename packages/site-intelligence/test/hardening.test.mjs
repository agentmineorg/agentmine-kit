import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isSafePublicUrl,
  extractStatsFromText,
} from '../src/index.mjs';

test('isSafePublicUrl blocks SSRF bypass tricks (decimal/hex/octal IPs, IPv6-mapped IPv4, CGNAT, metadata, credentials)', () => {
  const blockedUrls = [
    'http://127.0.0.1/admin',
    'http://0.0.0.0/',
    'http://2130706433/',
    'http://0x7f000001/',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://169.254.169.254/latest/meta-data/',
    'http://100.64.0.1/internal',
    'http://metadata.google.internal/computeMetadata/v1/',
    'https://user:pass@x.com/status/1',
    'file:///etc/passwd',
    'http://intranet/secret',
  ];
  for (const u of blockedUrls) {
    assert.equal(isSafePublicUrl(u), false, `Expected SSRF URL to be blocked: ${u}`);
  }
  assert.equal(isSafePublicUrl('https://x.com/agentmine/status/123'), true);
  assert.equal(isSafePublicUrl('https://github.com/agentmineorg/agentmine-kit'), true);
});

test('extractStatsFromText safely ignores malformed custom regex patterns', () => {
  const stats = extractStatsFromText('12.5K views 340 likes', { broken: '[unclosed(group' });
  assert.equal(stats.views, 12500);
  assert.equal(stats.likes, 340);
  assert.equal(stats.broken, 0);
});
