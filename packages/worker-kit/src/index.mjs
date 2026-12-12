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

function bytesToBase64(arr) {
  const bytes = arr instanceof Uint8Array ? arr : new Uint8Array(arr || []);
  const CHUNK = 0x8000;
  let bin = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

function base64ToBytes(b64) {
  const bin = atob(String(b64 || ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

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

function escapeRegexLiteral(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Tiny zero-dep Edge URL Router supporting :param path segments, regex-safe static literals,
 * automatic JSON error formatting for thrown errors, and CORS header merging.
 */
export function createEdgeRouter({ corsHeaders = null } = {}) {
  const routes = [];

  function add(method, pattern, handler) {
    const clean = String(pattern || '/').replace(/\/+$/, '') || '/';
    const keys = [];
    const parts = clean.split('/').map((seg) => {
      if (seg.startsWith(':') && seg.length > 1) {
        keys.push(seg.slice(1));
        return '([^/]+)';
      }
      return escapeRegexLiteral(seg);
    });
    const regexStr = parts.join('/') || '/';
    routes.push({
      method: method.toUpperCase(),
      regex: new RegExp(`^${regexStr}$`),
      keys,
      handler,
    });
  }

  function applyExtraHeaders(resp, extraHeaders) {
    if (!resp || !extraHeaders || Object.keys(extraHeaders).length === 0) return resp;
    const merged = new Headers(resp.headers);
    for (const [k, v] of Object.entries(extraHeaders)) {
      if (!merged.has(k)) merged.set(k, v);
    }
    return new Response(resp.body, { status: resp.status, statusText: resp.statusText, headers: merged });
  }

  return {
    get: (p, h) => add('GET', p, h),
    post: (p, h) => add('POST', p, h),
    put: (p, h) => add('PUT', p, h),
    patch: (p, h) => add('PATCH', p, h),
    delete: (p, h) => add('DELETE', p, h),
    all: (p, h) => add('ALL', p, h),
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
        try {
          r.keys.forEach((k, i) => {
            params[k] = decodeURIComponent(m[i + 1] || '');
          });
        } catch {
          return jsonResponse({ ok: false, error: 'Malformed percent-encoding in route parameter.' }, { status: 400, headers: extraHeaders });
        }
        try {
          const resp = await r.handler({ request, env, ctx, url, params });
          return applyExtraHeaders(resp, extraHeaders);
        } catch (err) {
          const status = Number(err?.statusCode) >= 400 && Number(err?.statusCode) < 600 ? Number(err.statusCode) : 500;
          return jsonResponse(
            { ok: false, error: err?.message || 'Internal edge error.', code: err?.code || 'EDGE_ERROR' },
            { status, headers: extraHeaders }
          );
        }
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
 * KV-backed (or bounded in-memory fallback) fixed-window rate limiter for Cloudflare Workers.
 * Automatically prunes stale buckets in memory to prevent unbounded growth.
 */
export function createEdgeRateLimiter({ kv = null, limit = 60, windowSec = 3600, maxMemoryKeys = 5000 } = {}) {
  const mem = new Map(); // key -> { count, bucket }

  function pruneOldBuckets(currentBucket) {
    if (mem.size <= maxMemoryKeys) return;
    for (const [k, v] of mem.entries()) {
      if (v.bucket < currentBucket) mem.delete(k);
      if (mem.size <= Math.floor(maxMemoryKeys * 0.75)) break;
    }
  }

  return {
    async check(identifier, nowMs = Date.now()) {
      const safeWindow = Math.max(1, Number(windowSec) || 60);
      const bucket = Math.floor(nowMs / (safeWindow * 1000));
      const key = `rl:${identifier}:${bucket}`;
      if (kv && typeof kv.get === 'function' && typeof kv.put === 'function') {
        const cur = Number((await kv.get(key)) || 0);
        if (cur >= limit) return { allowed: false, remaining: 0, count: cur };
        await kv.put(key, String(cur + 1), { expirationTtl: safeWindow + 60 });
        return { allowed: true, remaining: Math.max(0, limit - cur - 1), count: cur + 1 };
      }
      pruneOldBuckets(bucket);
      const cur = Number(mem.get(key)?.count || 0);
      if (cur >= limit) return { allowed: false, remaining: 0, count: cur };
      mem.set(key, { count: cur + 1, bucket });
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
  return bytesToBase64(enc.encode(str)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function b64UrlDecodeStr(b64) {
  const clean = String(b64 || '').replace(/=+$/g, '');
  const padLen = (4 - (clean.length % 4)) % 4;
  const padded = clean.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);
  return dec.decode(base64ToBytes(padded));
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
  if (targetUrl.username || targetUrl.password) {
    return { ok: false, status: 400, error: 'Callback URL must not embed credentials.' };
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
 * Uses chunk-safe Base64 encoding (handles >100KB payloads without stack overflow),
 * per-envelope random HKDF salt (v2), optional AAD, and backward-compatible v1 decrypt.
 */
export function createEdgeCryptoVault({ masterSecret, info = 'agentmine-edge-vault-v1' } = {}) {
  if (!masterSecret || String(masterSecret).length < 16) {
    throw new Error('masterSecret must be at least 16 characters.');
  }

  async function deriveAesKey(saltBytes) {
    const baseKey = await crypto.subtle.importKey('raw', enc.encode(String(masterSecret)), 'HKDF', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: saltBytes, info: enc.encode(info) },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  return {
    async encrypt(plaintext, { aad = '' } = {}) {
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const key = await deriveAesKey(salt);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const params = aad
        ? { name: 'AES-GCM', iv, additionalData: enc.encode(String(aad)) }
        : { name: 'AES-GCM', iv };
      const ct = new Uint8Array(await crypto.subtle.encrypt(params, key, enc.encode(String(plaintext))));
      const env = { v: 2, salt: bytesToBase64(salt), iv: bytesToBase64(iv), ct: bytesToBase64(ct) };
      if (aad) env.aad = String(aad);
      return env;
    },
    async decrypt(envelope, { expectedAad = null } = {}) {
      if (!envelope || typeof envelope !== 'object' || !envelope.iv || !envelope.ct) {
        throw new Error('Invalid edge vault envelope.');
      }
      const saltBytes = envelope.v === 2 && envelope.salt
        ? base64ToBytes(envelope.salt)
        : enc.encode('agentmine-salt-v1');
      const key = await deriveAesKey(saltBytes);
      const aadVal = expectedAad !== null ? String(expectedAad) : (envelope.aad ? String(envelope.aad) : '');
      const params = aadVal
        ? { name: 'AES-GCM', iv: base64ToBytes(envelope.iv), additionalData: enc.encode(aadVal) }
        : { name: 'AES-GCM', iv: base64ToBytes(envelope.iv) };
      const pt = await crypto.subtle.decrypt(params, key, base64ToBytes(envelope.ct));
      return dec.decode(pt);
    },
  };
}
