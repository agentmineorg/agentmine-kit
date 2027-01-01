/**
 * @agentmine/server-kit — Zero-Dependency Layer-1 ($0) HTTP Server Chassis
 *
 * Extracted from agentmine-content-desk/src/server.mjs, shortforge-studio/src/services/event-bus.mjs,
 * agentmine/server/src/skillDoc.ts, and agentmine-flow-studio/src/server.mjs.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
});

export function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

export async function readJson(req, maxBytes = 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const err = new Error('Payload too large.');
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    const err = new Error('Invalid JSON payload.');
    err.statusCode = 400;
    throw err;
  }
}

export function resolveSafeSubpath(baseDir, rawRel) {
  try {
    const cleanRel = decodeURIComponent(String(rawRel || '')).replace(/^\/+/, '');
    const root = path.resolve(baseDir);
    const resolved = path.resolve(root, cleanRel);
    if (resolved !== root && !resolved.startsWith(root + path.sep)) return null;
    return resolved;
  } catch {
    return null;
  }
}

export function serveStaticFile(res, filePath, cacheControl = 'no-cache') {
  if (!filePath || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return false;
  }
  const ext = path.extname(filePath).toLowerCase();
  const data = fs.readFileSync(filePath);
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Content-Length': data.length,
    'Cache-Control': cacheControl,
  });
  res.end(data);
  return true;
}

export function serveMediaWithRange(req, res, filePath) {
  if (!filePath || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    res.writeHead(404);
    res.end('Media not found');
    return false;
  }
  const stat = fs.statSync(filePath);
  const total = stat.size;
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const range = req.headers?.range;

  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
    if (!m || (!m[1] && !m[2])) {
      res.writeHead(416, { 'Content-Range': `bytes */${total}` });
      res.end();
      return true;
    }
    let start;
    let end;
    if (!m[1] && m[2]) {
      // RFC 9110 suffix-byte-range-spec: bytes=-500 means the last 500 bytes
      const suffixLen = Number(m[2]);
      if (suffixLen <= 0) {
        res.writeHead(416, { 'Content-Range': `bytes */${total}` });
        res.end();
        return true;
      }
      start = Math.max(0, total - suffixLen);
      end = total - 1;
    } else {
      start = Number(m[1]);
      end = m[2] ? Math.min(total - 1, Number(m[2])) : total - 1;
    }
    if (start >= total || start > end) {
      res.writeHead(416, { 'Content-Range': `bytes */${total}` });
      res.end();
      return true;
    }
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1,
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=3600',
    });
    fs.createReadStream(filePath, { start, end }).pipe(res);
    return true;
  }

  res.writeHead(200, {
    'Accept-Ranges': 'bytes',
    'Content-Length': total,
    'Content-Type': contentType,
    'Cache-Control': 'public, max-age=3600',
  });
  fs.createReadStream(filePath).pipe(res);
  return true;
}

export function hashFileShort(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return '0';
    return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex').slice(0, 8);
  } catch {
    return '0';
  }
}

export function parseUiCookie(cookieHeader = '') {
  const m = /(?:^|;\s*)am_ui=([^;]+)/.exec(String(cookieHeader || ''));
  if (!m) return null;
  try {
    const [theme, skin, hand] = decodeURIComponent(m[1]).split('|');
    const validThemes = new Set(['dark', 'light']);
    const validSkins = new Set(['x', 'tiktok', 'google', 'reddit', 'facebook', 'microsoft']);
    const validHands = new Set(['right', 'left']);
    return {
      theme: validThemes.has(theme) ? theme : 'dark',
      skin: validSkins.has(skin) ? skin : 'x',
      hand: validHands.has(hand) ? hand : 'right',
    };
  } catch {
    return null;
  }
}

/**
 * Injects 0ms pre-paint SSR theme/skin/hand from `am_ui` cookie and rewrites local asset URLs
 * with SHA-256 `?v=<8-char-hash>` query params to prevent Cloudflare cache skew.
 */
export function renderVersionedHtmlString(rawHtml, { cookieHeader = '', assetFileMap = {} } = {}) {
  let html = String(rawHtml || '');
  const ui = parseUiCookie(cookieHeader);
  if (ui) {
    html = html.replace(
      /<html\b([^>]*)data-skin="[^"]*"([^>]*)data-theme="[^"]*"([^>]*)data-hand="[^"]*"([^>]*)>/i,
      `<html$1data-skin="${ui.skin}"$2data-theme="${ui.theme}"$3data-hand="${ui.hand}"$4>`
    );
  }
  for (const [href, filePath] of Object.entries(assetFileMap)) {
    const hash = hashFileShort(filePath);
    if (hash && hash !== '0') {
      html = html.replaceAll(`"${href}"`, `"${href}?v=${hash}"`);
    }
  }
  return html;
}

export function serveVersionedHtml(req, res, { htmlString = null, htmlPath = null, assetFileMap = {} } = {}) {
  const source = htmlString !== null ? htmlString : fs.readFileSync(htmlPath, 'utf8');
  const html = renderVersionedHtmlString(source, {
    cookieHeader: req?.headers?.cookie || '',
    assetFileMap,
  });
  const buf = Buffer.from(html, 'utf8');
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': buf.length,
    'Cache-Control': 'no-store, no-cache, must-revalidate',
  });
  res.end(buf);
}

/**
 * Serves `/kit/<pkg>/<file>` safely from `agentmine-kit/packages/<pkg>/src/<file>`.
 */
export function serveKitAsset(pathname, res, kitPackagesDir, opts = {}) {
  const m = /^\/kit\/([a-z0-9-]+)\/(.+)$/.exec(String(pathname || ''));
  if (!m) return false;
  const pkgDir = path.join(kitPackagesDir, m[1], 'src');
  const target = resolveSafeSubpath(pkgDir, m[2]);
  if (!target || !fs.existsSync(target) || !fs.statSync(target).isFile()) return false;
  const cacheControl = opts.cacheControl
    || (opts.immutable ? 'public, max-age=31536000, immutable' : 'public, max-age=300, stale-while-revalidate=3600');
  return serveStaticFile(res, target, cacheControl);
}

/**
 * Per-owner Server-Sent Events (SSE) real-time event bus.
 * Extracted from shortforge-studio/src/services/event-bus.mjs & proxy-daemon.mjs.
 */
export function createSseEventBus({ heartbeatMs = 25_000 } = {}) {
  const clientsByOwner = new Map(); // ownerId -> Set<res>

  function subscribe(ownerId, req, res) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, ownerId, ts: new Date().toISOString() })}\n\n`);

    if (!clientsByOwner.has(ownerId)) clientsByOwner.set(ownerId, new Set());
    const set = clientsByOwner.get(ownerId);
    set.add(res);

    const timer = heartbeatMs > 0
      ? setInterval(() => {
          try {
            res.write(': heartbeat\n\n');
          } catch {
            cleanup();
          }
        }, heartbeatMs)
      : null;

    function cleanup() {
      if (timer) clearInterval(timer);
      set.delete(res);
      if (set.size === 0) clientsByOwner.delete(ownerId);
    }

    req?.on?.('close', cleanup);
    return cleanup;
  }

  function emit(ownerId, eventName, payload = {}) {
    const set = clientsByOwner.get(ownerId);
    if (!set || set.size === 0) return 0;
    const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    let sent = 0;
    for (const res of [...set]) {
      try {
        res.write(frame);
        sent += 1;
      } catch {
        set.delete(res);
      }
    }
    return sent;
  }

  function closeAll() {
    for (const set of clientsByOwner.values()) {
      for (const res of set) {
        try {
          res.end();
        } catch {}
      }
    }
    clientsByOwner.clear();
  }

  return {
    subscribe,
    emit,
    closeAll,
    clientCount(ownerId = null) {
      if (ownerId) return clientsByOwner.get(ownerId)?.size || 0;
      let total = 0;
      for (const s of clientsByOwner.values()) total += s.size;
      return total;
    },
  };
}

/**
 * Stale-While-Revalidate (SWR) non-blocking async cache so UI routes stay under 250ms.
 */
export function createSwrCache({ ttlMs = 15_000, staleMs = 60_000 } = {}) {
  const entries = new Map(); // key -> { value, freshUntil, staleUntil, inflight }

  return {
    async get(key, loader) {
      const now = Date.now();
      const hit = entries.get(key);
      if (hit && hit.freshUntil > now) return hit.value;
      if (hit && hit.staleUntil > now) {
        if (!hit.inflight) {
          hit.inflight = Promise.resolve()
            .then(() => loader())
            .then((val) => {
              entries.set(key, {
                value: val,
                freshUntil: Date.now() + ttlMs,
                staleUntil: Date.now() + staleMs,
                inflight: null,
              });
            })
            .catch(() => {
              hit.inflight = null;
            });
        }
        return hit.value;
      }
      const value = await loader();
      entries.set(key, {
        value,
        freshUntil: Date.now() + ttlMs,
        staleUntil: Date.now() + staleMs,
        inflight: null,
      });
      return value;
    },
    invalidate(key) {
      if (key === undefined) entries.clear();
      else entries.delete(key);
    },
  };
}

/**
 * In-memory sliding-window rate limiter.
 */
export function createRateLimiter({ limit = 120, windowMs = 60_000, maxKeys = 5000 } = {}) {
  const buckets = new Map();
  return {
    check(key, now = Date.now()) {
      const cutoff = now - windowMs;
      if (buckets.size > maxKeys) {
        for (const [k, timestamps] of buckets.entries()) {
          if (timestamps.length === 0 || timestamps[timestamps.length - 1] <= cutoff) {
            buckets.delete(k);
          }
          if (buckets.size <= Math.floor(maxKeys * 0.75)) break;
        }
      }
      const list = (buckets.get(key) || []).filter((ts) => ts > cutoff);
      if (list.length >= limit) {
        buckets.set(key, list);
        return { allowed: false, remaining: 0, retryAfterMs: Math.max(0, list[0] + windowMs - now) };
      }
      list.push(now);
      buckets.set(key, list);
      return { allowed: true, remaining: Math.max(0, limit - list.length), retryAfterMs: 0 };
    },
  };
}

/**
 * Agent-discoverable `/llms.txt` and `/SKILL.md` generators (extracted from agentmine & agentmine-models).
 */
export function buildLlmsTxt({ title, description, origin = '', endpoints = [] } = {}) {
  const lines = [
    `# ${title || 'AgentMine App'}`,
    '',
    `> ${description || 'Autonomous AgentMine application built on @agentmine/framework.'}`,
    '',
    '## Endpoints',
    ...endpoints.map((e) => `- ${e.method || 'GET'} ${origin}${e.path}: ${e.summary || ''}`),
    '',
  ];
  return lines.join('\n');
}

export function buildSkillMarkdown({ slug, title, description, origin = '', endpoints = [], capabilities = [] } = {}) {
  const lines = [
    '---',
    `name: ${slug || 'agentmine-app'}`,
    `description: ${description || title || 'AgentMine App'}`,
    '---',
    '',
    `# ${title || slug}`,
    '',
    description || '',
    '',
    '## Capabilities',
    ...(capabilities.length > 0 ? capabilities.map((c) => `- ${c}`) : ['- Full single & batch CRUD APIs', '- Layer-1 ($0) deterministic execution & Glass-Box audit log']),
    '',
    '## HTTP API',
    ...endpoints.map((e) => `- \`${e.method || 'GET'} ${origin}${e.path}\` — ${e.summary || ''}`),
    '',
  ];
  return lines.join('\n');
}
