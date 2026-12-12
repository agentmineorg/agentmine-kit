/**
 * @agentmine/worker-kit — Zero-Dependency Cloudflare Worker & Edge Layer-1 ($0) Kit
 *
 * Extracted from agentmine (oauthRelay.ts, worker/index.ts), agentmine-models (admin-auth.js,
 * catalog-store.js), agentmine-transparencia (withEdgeCache, dual-mode storage.js),
 * and cycle-options-studio (wrapDoSql).
 *
 * Uses strictly Web Standard APIs (URL, Request, Response, crypto.subtle, TextEncoder) so it runs
 * identically in Cloudflare Workers and Node.js >= 20.
 */

const enc = new TextEncoder();
const dec = new TextDecoder();

export function jsonResponse(data, { status = 200, headers = {}, cacheControl = 'no-store' } = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cacheControl,
      ...headers,
    },
  });
}

export async function readRequestJson(request, maxBytes = 1024 * 1024) {
  const text = await request.text();
  if (enc.encode(text).byteLength > maxBytes) {
    const err = new Error('Payload too large.');
    err.statusCode = 413;
    throw err;
  }
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    const err = new Error('Invalid JSON payload.');
    err.statusCode = 400;
    throw err;
  }
}

/**
 * Tiny zero-dep Edge URL Router supporting :param path segments.
 */
export function createEdgeRouter({ corsHeaders = null } = {}) {
  const routes = [];

  function add(method, pattern, handler) {
    const keys = [];
    const regexStr = pattern
      .replace(/\/+$/, '')
      .replace(/:([a-zA-Z0-9_]+)/g, (_, key) => {
        keys.push(key);
        return '([^/]+)';
      });
    routes.push({
      method: method.toUpperCase(),
      regex: new RegExp(`^${regexStr || '/'}$`),
      keys,
      handler,
    });
  }

  return {
    get: (p, h) => add('GET', p, h),
    post: (p, h) => add('POST', p, h),
    put: (p, h) => add('PUT', p, h),
    patch: (p, h) => add('PATCH', p, h),
    delete: (p, h) => add('DELETE', p, h),
    async handle(request, env = {}, ctx = {}) {
      const extraHeaders = typeof corsHeaders === 'function' ? corsHeaders(request) : (corsHeaders || {});
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: extraHeaders });
      }
      const url = new URL(request.url);
      const pathname = url.pathname.replace(/\/+$/, '') || '/';
      const method = request.method.toUpperCase();

      for (const r of routes) {
        if (r.method !== method && r.method !== 'ALL') continue;
        const m = r.regex.exec(pathname);
        if (!m) continue;
        const params = {};
        r.keys.forEach((k, i) => {
          params[k] = decodeURIComponent(m[i + 1] || '');
        });
        const resp = await r.handler({ request, env, ctx, url, params });
        if (resp && Object.keys(extraHeaders).length > 0) {
          const merged = new Headers(resp.headers);
          for (const [k, v] of Object.entries(extraHeaders)) {
            if (!merged.has(k)) merged.set(k, v);
          }
          return new Response(resp.body, { status: resp.status, statusText: resp.statusText, headers: merged });
        }
        return resp;
      }
      return jsonResponse({ ok: false, error: 'Route not found.' }, { status: 404, headers: extraHeaders });
    },
  };
}

/**
 * Cloudflare Edge Cache SWR wrapper (`caches.default` + `ctx.waitUntil`).
 * Extracted from agentmine-transparencia/src/index.js.
 */
export async function withEdgeCache(request, ctx, { ttlSec = 120, swrSec = 600, cache = null } = {}, loader) {
  const edgeCache = cache || globalThis.caches?.default || null;
  if (!edgeCache || request.method !== 'GET') {
    return loader();
  }
  const cacheKey = new Request(request.url, { method: 'GET' });
  const hit = await edgeCache.match(cacheKey);
  if (hit) return hit;

  const fresh = await loader();
  if (fresh && fresh.ok) {
    const clone = fresh.clone();
    const headers = new Headers(clone.headers);
    headers.set('Cache-Control', `public, max-age=${ttlSec}, stale-while-revalidate=${swrSec}`);
    const toStore = new Response(clone.body, { status: clone.status, headers });
    if (typeof ctx?.waitUntil === 'function') {
      ctx.waitUntil(edgeCache.put(cacheKey, toStore));
    } else {
      await edgeCache.put(cacheKey, toStore);
    }
  }
  return fresh;
}

/**
 * KV-backed (or in-memory fallback) fixed-window rate limiter for Cloudflare Workers.
 * Extracted from agentmine-models/src/catalog-store.js.
 */
export function createEdgeRateLimiter({ kv = null, limit = 60, windowSec = 3600 } = {}) {
  const mem = new Map();

  return {
    async check(identifier, nowMs = Date.now()) {
      const bucket = Math.floor(nowMs / (windowSec * 1000));
      const key = `rl:${identifier}:${bucket}`;
      if (kv && typeof kv.get === 'function' && typeof kv.put === 'function') {
        const cur = Number((await kv.get(key)) || 0);
        if (cur >= limit) return { allowed: false, remaining: 0, count: cur };
        await kv.put(key, String(cur + 1), { expirationTtl: windowSec + 60 });
        return { allowed: true, remaining: Math.max(0, limit - cur - 1), count: cur + 1 };
      }
      const cur = Number(mem.get(key) || 0);
      if (cur >= limit) return { allowed: false, remaining: 0, count: cur };
      mem.set(key, cur + 1);
      return { allowed: true, remaining: Math.max(0, limit - cur - 1), count: cur + 1 };
    },
  };
}

/**
 * Stateless zero-secret OAuth Redirect Relay for local-first AgentMine nodes.
 * Extracted from agentmine/server/src/oauthRelay.ts.
 * Enforces strict open-redirect protection: target callback MUST match `/api/oauth/callback/<platform>`.
 */
function b64UrlEncodeStr(str) {
  const bytes = enc.encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function b64UrlDecodeStr(b64) {
  const padded = String(b64).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(b64).length + 3) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return dec.decode(bytes);
}

export function encodeOAuthRelayState({ targetCallback, innerState = '' }) {
  const payload = JSON.stringify({ t: String(targetCallback || ''), s: String(innerState || '') });
  return `amrelay1.${b64UrlEncodeStr(payload)}`;
}

export function resolveOAuthRelayRedirect(platform, searchParams) {
  const cleanPlatform = String(platform || '').trim().toLowerCase();
  if (!/^[a-z0-9_-]{2,32}$/.test(cleanPlatform)) {
    return { ok: false, status: 400, error: 'Invalid OAuth platform identifier.' };
  }
  const rawState = searchParams.get('state') || '';
  if (!rawState.startsWith('amrelay1.')) {
    return { ok: false, status: 400, error: 'Missing or invalid relay state envelope.' };
  }
  let parsed;
  try {
    parsed = JSON.parse(b64UrlDecodeStr(rawState.slice('amrelay1.'.length)));
  } catch {
    return { ok: false, status: 400, error: 'Corrupted relay state payload.' };
  }
  let targetUrl;
  try {
    targetUrl = new URL(String(parsed?.t || ''));
  } catch {
    return { ok: false, status: 400, error: 'Invalid relay callback URL.' };
  }
  if (targetUrl.protocol !== 'http:' && targetUrl.protocol !== 'https:') {
    return { ok: false, status: 400, error: 'Unsupported callback protocol.' };
  }
  const expectedPath = `/api/oauth/callback/${cleanPlatform}`;
  if (targetUrl.pathname !== expectedPath) {
    return { ok: false, status: 400, error: `Open-redirect blocked: callback path must equal "${expectedPath}".` };
  }

  // Forward only safe OAuth query fields
  const allowedKeys = ['code', 'error', 'error_description', 'scope'];
  for (const k of allowedKeys) {
    const val = searchParams.get(k);
    if (val !== null) targetUrl.searchParams.set(k, val);
  }
  if (parsed?.s) targetUrl.searchParams.set('state', String(parsed.s));

  return {
    ok: true,
    redirectUrl: targetUrl.toString(),
    headers: {
      Location: targetUrl.toString(),
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    },
  };
}

/**
 * Pure WebCrypto HKDF-SHA256 + AES-256-GCM Edge Secret Vault (for Cloudflare Workers KV).
 * Extracted from agentmine-models/src/admin-auth.js.
 */
export function createEdgeCryptoVault({ masterSecret, info = 'agentmine-edge-vault-v1' } = {}) {
  if (!masterSecret || String(masterSecret).length < 16) {
    throw new Error('masterSecret must be at least 16 characters.');
  }

  async function deriveAesKey() {
    const baseKey = await crypto.subtle.importKey('raw', enc.encode(String(masterSecret)), 'HKDF', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('agentmine-salt-v1'), info: enc.encode(info) },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  return {
    async encrypt(plaintext) {
      const key = await deriveAesKey();
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(String(plaintext))));
      const toB64 = (arr) => btoa(String.fromCharCode(...arr));
      return { v: 1, iv: toB64(iv), ct: toB64(ct) };
    },
    async decrypt(envelope) {
      const key = await deriveAesKey();
      const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
      const pt = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: fromB64(envelope.iv) },
        key,
        fromB64(envelope.ct)
      );
      return dec.decode(pt);
    },
  };
}
