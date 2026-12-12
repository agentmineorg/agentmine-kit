/**
 * @agentmine/site-intelligence — Layer-1 ($0) Declarative Site Customization
 * & Time-Series Web Intelligence Engine.
 *
 * Unifies and elevates patterns from agentmine-content-desk (signals-service, url-ingestor,
 * computeVelocityMetrics), agentmine-browser-bridge (nuance-analyzer, flow-recipe-healer),
 * and agentmine-models (validatePublicUrl).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const AUTH_OR_BOILERPLATE_RE =
  /\b(continuar con google|continue with google|continuar con apple|continue with apple|se abre en una pesta[nñ]a nueva|opens in a new tab|inicia sesi[oó]n|iniciar sesi[oó]n|sign in to|log in to|log into instagram|log in with facebook|create new account|create account|crear cuenta|registrarte|aceptar todas las cookies|accept all cookies|pol[ií]tica de privacidad|privacy policy|t[eé]rminos de servicio|terms of service|forgot password|don't have an account|meta verified)\b/i;

export const BOT_BLOCK_RE =
  /\b(blocked by network security|whoa there, pardner|verify you are human|access denied|too many requests|unusual traffic from your computer|just a moment\.\.\.)\b/i;

export const LOGIN_URL_RE = /(\/i\/flow\/login|\/login\b|\/accounts\/login|\/signin\b|\/auth\/|accounts\.google\.com)/i;

const PRIVATE_IP_RE =
  /^(?:127\.|10\.|192\.168\.|169\.254\.|0\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|172\.(?:1[6-9]|2\d|3[01])\.|::1$|::0?$|fc[0-9a-f]{2}:|fd[0-9a-f]{2}:|fe[89ab][0-9a-f]:|::ffff:(?:127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(?:1[6-9]|2\d|3[01])\.|7f|0a|c0a8|a9fe))/i;

const NUMERIC_OBFUSCATED_IP_RE = /^(?:\d+|0x[0-9a-f]+|0[0-7]+(?:\.0?[0-7]+)*)$/i;

export function isSafePublicUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    if (u.username || u.password) return false;
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!host || host === 'localhost' || host === '0.0.0.0' || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.localhost')) {
      return false;
    }
    if (PRIVATE_IP_RE.test(host)) return false;
    if (NUMERIC_OBFUSCATED_IP_RE.test(host)) return false;
    if (!host.includes('.')) return false;
    return true;
  } catch {
    return false;
  }
}

export function parseCompactNumber(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.max(0, Math.round(raw));
  const str = String(raw || '').trim().replace(/,/g, '');
  if (!str) return 0;
  const m = /^(\d+(?:\.\d+)?)\s*([kmb])?$/i.exec(str);
  if (!m) {
    const digits = str.replace(/[^\d]/g, '');
    return digits ? Number(digits) : 0;
  }
  const n = Number(m[1]);
  const suffix = (m[2] || '').toLowerCase();
  if (suffix === 'k') return Math.round(n * 1_000);
  if (suffix === 'm') return Math.round(n * 1_000_000);
  if (suffix === 'b') return Math.round(n * 1_000_000_000);
  return Math.round(n);
}

export function parseAgeToIso(ageInput = '', nowMs = Date.now()) {
  const clean = String(ageInput || '').trim().toLowerCase();
  if (!clean) return new Date(nowMs).toISOString();
  const parsedDate = Date.parse(clean);
  if (Number.isFinite(parsedDate) && clean.includes('-')) {
    return new Date(parsedDate).toISOString();
  }
  const m = /(\d+(?:\.\d+)?)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|wk|week|weeks)\b/.exec(clean);
  if (!m) return new Date(nowMs).toISOString();
  const qty = Number(m[1]);
  const unit = m[2][0];
  const msMap = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };
  return new Date(nowMs - qty * (msMap[unit] || 3_600_000)).toISOString();
}

export function extractStatsFromText(text = '', customPatterns = null) {
  const str = String(text || '');
  const pick = (re) => {
    try {
      const regex = re instanceof RegExp ? re : new RegExp(re, 'i');
      const m = regex.exec(str);
      return m ? parseCompactNumber(m[1]) : 0;
    } catch {
      return 0;
    }
  };
  const base = {
    views: pick(/(\d[\d,]*(?:\.\d+)?[kmb]?)\s*(?:views?|impressions?)/i),
    likes: pick(/(\d[\d,]*(?:\.\d+)?[kmb]?)\s*(?:likes?|upvotes?|hearts?)/i),
    replies: pick(/(\d[\d,]*(?:\.\d+)?[kmb]?)\s*(?:replies?|comments?)/i),
    reposts: pick(/(\d[\d,]*(?:\.\d+)?[kmb]?)\s*(?:reposts?|retweets?|shares?)/i),
    bookmarks: pick(/(\d[\d,]*(?:\.\d+)?[kmb]?)\s*(?:bookmarks?|saves?)/i),
    followers: pick(/(\d[\d,]*(?:\.\d+)?[kmb]?)\s*(?:followers?|subscribers?)/i),
    stars: pick(/(\d[\d,]*(?:\.\d+)?[kmb]?)\s*(?:stars?)/i),
    forks: pick(/(\d+(?:\.\d+)?[kmb]?)\s*(?:forks?)/i),
  };
  if (customPatterns && typeof customPatterns === 'object') {
    for (const [metricKey, pattern] of Object.entries(customPatterns)) {
      if (pattern) base[metricKey] = pick(pattern);
    }
  }
  return base;
}

export const BUILTIN_SITE_ADAPTERS = Object.freeze([
  {
    id: 'x',
    name: 'X (Twitter)',
    domains: ['x.com', 'twitter.com'],
    entityType: 'post',
    riskLevel: 'autonomous',
    surfaces: [
      { surface: 'bookmark', pathIncludes: '/bookmarks' },
      { surface: 'like', pathIncludes: '/likes' },
      { surface: 'comment', pathIncludes: '/status/' },
      { surface: 'comment', pathIncludes: '/with_replies' },
      { surface: 'feed', pathIncludes: '/' },
    ],
    chromeExact: ['home', 'explore', 'notifications', 'messages', 'grok', 'bookmarks', 'profile', 'more', 'post', 'for you', 'following'],
    trackedMetrics: ['views', 'likes', 'replies', 'reposts', 'bookmarks', 'followers'],
    description: 'Extracts posts, replies, bookmarks, and profile stats from X timelines and status pages.',
  },
  {
    id: 'youtube',
    name: 'YouTube',
    domains: ['youtube.com', 'youtu.be'],
    entityType: 'video',
    riskLevel: 'autonomous',
    surfaces: [
      { surface: 'like', queryIncludes: 'list=ll' },
      { surface: 'bookmark', queryIncludes: 'list=wl' },
      { surface: 'post', pathIncludes: '/shorts/' },
      { surface: 'post', pathIncludes: '/watch' },
      { surface: 'feed', pathIncludes: '/' },
    ],
    chromeExact: ['home', 'shorts', 'subscriptions', 'you', 'history', 'playlists', 'watch later', 'liked videos', 'downloads', 'about', 'terms', 'privacy'],
    trackedMetrics: ['views', 'likes', 'replies', 'followers'],
    description: 'Extracts YouTube videos, Shorts, channel subscriber counts, and engagement over time.',
  },
  {
    id: 'tiktok',
    name: 'TikTok',
    domains: ['tiktok.com'],
    entityType: 'video',
    riskLevel: 'autonomous',
    surfaces: [
      { surface: 'bookmark', pathIncludes: '/favorite' },
      { surface: 'like', pathIncludes: '/liked' },
      { surface: 'post', pathIncludes: '/video/' },
      { surface: 'feed', pathIncludes: '/' },
    ],
    chromeExact: ['for you', 'explore', 'following', 'friends', 'live', 'messages', 'activity', 'upload', 'profile', 'more', 'share'],
    trackedMetrics: ['views', 'likes', 'replies', 'reposts', 'bookmarks', 'followers'],
    description: 'Extracts TikTok clip captions, view/like/share counters, and creator account metrics.',
  },
  {
    id: 'reddit',
    name: 'Reddit',
    domains: ['reddit.com'],
    entityType: 'post',
    riskLevel: 'autonomous',
    surfaces: [
      { surface: 'bookmark', pathIncludes: '/saved' },
      { surface: 'like', pathIncludes: '/upvoted' },
      { surface: 'comment', pathIncludes: '/comments/' },
      { surface: 'feed', pathIncludes: '/' },
    ],
    chromeExact: ['skip to main content', 'home', 'advertise on reddit', 'open chat', 'create post', 'open inbox', 'for you', 'following'],
    trackedMetrics: ['likes', 'replies', 'reposts'],
    description: 'Extracts Reddit threads, upvotes, comment velocity, and subreddit sentiment.',
  },
  {
    id: 'instagram',
    name: 'Instagram',
    domains: ['instagram.com'],
    entityType: 'post',
    riskLevel: 'autonomous',
    surfaces: [
      { surface: 'bookmark', pathIncludes: '/saved' },
      { surface: 'post', pathIncludes: '/reel/' },
      { surface: 'post', pathIncludes: '/p/' },
      { surface: 'feed', pathIncludes: '/' },
    ],
    chromeExact: ['home', 'search', 'explore', 'reels', 'messages', 'notifications', 'create', 'profile', 'more'],
    trackedMetrics: ['views', 'likes', 'replies', 'followers'],
    description: 'Extracts Instagram Reels/posts and account follower snapshots.',
  },
  {
    id: 'github',
    name: 'GitHub',
    domains: ['github.com'],
    entityType: 'repo',
    riskLevel: 'autonomous',
    surfaces: [
      { surface: 'post', pathIncludes: '/issues/' },
      { surface: 'post', pathIncludes: '/pull/' },
      { surface: 'profile', pathIncludes: '/' },
    ],
    chromeExact: ['code', 'issues', 'pull requests', 'actions', 'projects', 'wiki', 'security', 'insights', 'settings'],
    trackedMetrics: ['stars', 'forks', 'followers'],
    description: 'Tracks GitHub repository star/fork velocity, release activity, and maintainer growth.',
  },
]);

export function validateSiteAdapter(adapter) {
  const errors = [];
  if (!adapter || typeof adapter !== 'object') {
    return { valid: false, errors: ['Adapter must be an object.'] };
  }
  if (!adapter.id || !/^[a-z0-9_-]{1,40}$/i.test(String(adapter.id))) {
    errors.push('Adapter "id" must match /^[a-z0-9_-]{1,40}$/i.');
  }
  if (!adapter.name || String(adapter.name).trim().length < 2) {
    errors.push('Adapter "name" is required.');
  }
  if (!Array.isArray(adapter.domains) || adapter.domains.length === 0) {
    errors.push('Adapter must declare at least one domain (e.g. ["substack.com"]).');
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Registry supporting built-in + user-customized declarative site adapters.
 */
export function createSiteAdapterRegistry(initialAdapters = BUILTIN_SITE_ADAPTERS) {
  const map = new Map();
  for (const a of initialAdapters) {
    map.set(String(a.id).toLowerCase(), {
      ...a,
      id: String(a.id).toLowerCase(),
      domains: (a.domains || []).map((d) => String(d).toLowerCase().replace(/^www\./, '')),
      surfaces: Array.isArray(a.surfaces) ? a.surfaces : [],
      chromeExact: Array.isArray(a.chromeExact) ? a.chromeExact.map((s) => s.toLowerCase()) : [],
      trackedMetrics: Array.isArray(a.trackedMetrics) ? a.trackedMetrics : ['views', 'likes', 'replies'],
      metricPatterns: a.metricPatterns && typeof a.metricPatterns === 'object' ? a.metricPatterns : null,
      builtin: Boolean(a.builtin !== false && BUILTIN_SITE_ADAPTERS.some((b) => b.id === a.id)),
    });
  }

  return {
    list() {
      return [...map.values()];
    },
    get(id) {
      return map.get(String(id || '').toLowerCase()) || null;
    },
    register(adapter) {
      const check = validateSiteAdapter(adapter);
      if (!check.valid) throw new Error(check.errors.join(' '));
      const clean = {
        ...adapter,
        id: String(adapter.id).toLowerCase(),
        domains: adapter.domains.map((d) => String(d).toLowerCase().replace(/^www\./, '')),
        entityType: adapter.entityType || 'post',
        riskLevel: adapter.riskLevel === 'confirm' ? 'confirm' : 'autonomous',
        surfaces: Array.isArray(adapter.surfaces) ? adapter.surfaces : [{ surface: 'feed', pathIncludes: '/' }],
        chromeExact: Array.isArray(adapter.chromeExact) ? adapter.chromeExact.map((s) => String(s).toLowerCase()) : [],
        trackedMetrics: Array.isArray(adapter.trackedMetrics) && adapter.trackedMetrics.length > 0
          ? adapter.trackedMetrics
          : ['views', 'likes', 'replies'],
        metricPatterns: adapter.metricPatterns && typeof adapter.metricPatterns === 'object' ? adapter.metricPatterns : null,
        builtin: false,
      };
      map.set(clean.id, clean);
      return clean;
    },
    remove(id) {
      return map.delete(String(id || '').toLowerCase());
    },
    matchUrl(rawUrl) {
      try {
        const u = new URL(String(rawUrl || ''));
        const host = u.hostname.toLowerCase().replace(/^www\./, '');
        const p = u.pathname.toLowerCase();
        const qs = u.search.toLowerCase();
        for (const adapter of map.values()) {
          const domainHit = adapter.domains.some((d) => host === d || host.endsWith(`.${d}`));
          if (!domainHit) continue;
          let surface = 'feed';
          for (const rule of adapter.surfaces) {
            if (rule.queryIncludes && qs.includes(rule.queryIncludes.toLowerCase())) {
              surface = rule.surface;
              break;
            }
            if (rule.pathIncludes && p.includes(rule.pathIncludes.toLowerCase())) {
              surface = rule.surface;
              break;
            }
          }
          return { adapter, platform: adapter.id, surface, entityType: adapter.entityType || 'post' };
        }
        return null;
      } catch {
        return null;
      }
    },
  };
}

/**
 * Deterministic Layer-1 obstacle detector (login wall, CAPTCHA, 2FA, bot-block).
 * Never bypasses challenges — cleanly pauses/skips with human-readable instructions.
 */
export function detectPageObstacle(snapshot = {}, { url = '', title = '', platform = '' } = {}) {
  const challenge = snapshot?.data?.humanChallenge || snapshot?.humanChallenge || null;
  if (challenge?.detected) {
    return {
      blocked: true,
      code: challenge.type || 'login_wall',
      detail: challenge.message || `Human verification required on ${platform || 'this site'}.`,
    };
  }
  if (LOGIN_URL_RE.test(String(url || ''))) {
    return {
      blocked: true,
      code: 'login_wall',
      detail: `Sign-in page detected — sign into ${String(platform || 'this site').toUpperCase()} in Chrome, then sync again.`,
    };
  }
  const nodes = snapshot?.data?.nodes || snapshot?.nodes || [];
  const textBlob = `${title} ${nodes.slice(0, 60).map((n) => n?.name || n?.text || '').join(' ')}`;
  if (BOT_BLOCK_RE.test(textBlob)) {
    return {
      blocked: true,
      code: 'bot_block',
      detail: 'Anti-bot protection detected — verify manually in Chrome, then retry.',
    };
  }
  const authHits = (textBlob.match(new RegExp(AUTH_OR_BOILERPLATE_RE.source, 'gi')) || []).length;
  const articleCount = nodes.filter((n) => String(n?.role || '').toLowerCase() === 'article').length;
  const extractedMetrics = extractStatsFromText(textBlob);
  const hasRealMetrics = Object.values(extractedMetrics).some((v) => Number(v) > 0);
  if ((authHits >= 3 && articleCount === 0) || (authHits >= 2 && !hasRealMetrics && textBlob.trim().length < 260)) {
    return {
      blocked: true,
      code: 'login_wall',
      detail: `Sign-in wall detected on ${String(platform || 'site').toUpperCase()}.`,
    };
  }
  return { blocked: false, code: null, detail: null };
}

/**
 * Extracts structured entities + metrics from an ARIA snapshot using the matched Site Adapter.
 */
export function extractSiteIntelligence(snapshot = {}, { url = '', title = '', registry = createSiteAdapterRegistry() } = {}) {
  const matched = registry.matchUrl(url);
  const adapter = matched?.adapter || {
    id: 'generic',
    name: 'Generic Web',
    entityType: 'post',
    chromeExact: [],
    trackedMetrics: ['views', 'likes', 'replies'],
    metricPatterns: null,
  };
  const platform = matched?.platform || 'generic';
  const surface = matched?.surface || 'feed';

  const obstacle = detectPageObstacle(snapshot, { url, title, platform });
  if (obstacle.blocked) {
    return {
      ok: false,
      trust: 'untrusted_web_content',
      platform,
      surface,
      adapterId: adapter.id,
      obstacle,
      items: [],
    };
  }

  const nodes = snapshot?.data?.nodes || snapshot?.nodes || [];
  const chromeSet = new Set(adapter.chromeExact || []);
  const items = [];
  const seen = new Set();

  for (const node of nodes) {
    const role = String(node?.role || '').toLowerCase();
    const rawText = String(node?.name || node?.text || node?.value || '').replace(/\s+/g, ' ').trim();
    if (!rawText || rawText.length < 18) continue;
    if (rawText === '[REDACTED_SECRET_FIELD]') continue;
    if (chromeSet.has(rawText.toLowerCase())) continue;
    if (AUTH_OR_BOILERPLATE_RE.test(rawText) && rawText.length < 140) continue;
    if (!['article', 'heading', 'link', 'text', 'paragraph', 'listitem', ''].includes(role)) continue;

    const dedupeKey = rawText.slice(0, 90).toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const stats = extractStatsFromText(rawText, adapter.metricPatterns);
    const authorMatch = /@([a-zA-Z0-9_.-]{2,32})/.exec(rawText);
    const metrics = computeVelocityMetrics({ ...stats });

    items.push({
      platform,
      surface,
      adapterId: adapter.id,
      entityType: adapter.entityType || 'post',
      author: authorMatch ? `@${authorMatch[1]}` : '',
      text: rawText.slice(0, 600),
      url: node?.href || url,
      stats,
      velocity: metrics,
      capturedAt: new Date().toISOString(),
    });
    if (items.length >= 40) break;
  }

  return {
    ok: true,
    trust: 'untrusted_web_content',
    platform,
    surface,
    adapterId: adapter.id,
    obstacle: null,
    count: items.length,
    items,
  };
}

/**
 * Deterministic Layer-1 velocity, interval delta, engagement rate & acceleration calculator.
 */
export function computeVelocityMetrics({
  views = 0,
  likes = 0,
  replies = 0,
  reposts = 0,
  bookmarks = 0,
  followers = 0,
  stars = 0,
  publishedAt = '',
  prevSnapshot = null,
  capturedAt = new Date().toISOString(),
} = {}) {
  const v = Math.max(0, Number(views || 0));
  const l = Math.max(0, Number(likes || 0));
  const r = Math.max(0, Number(replies || 0));
  const rp = Math.max(0, Number(reposts || 0));
  const bm = Math.max(0, Number(bookmarks || 0));

  const nowMs = Date.parse(capturedAt) || Date.now();
  const pubMs = publishedAt ? Date.parse(publishedAt) : NaN;
  const ageHours = Number.isFinite(pubMs) ? Math.max(0.25, (nowMs - pubMs) / 3_600_000) : 24;

  const weightedEngagements = l + r * 3 + rp * 2.5 + bm * 2 + Number(stars || 0) * 2;
  const engagementRate = v > 0 ? Number(((weightedEngagements / v) * 100).toFixed(2)) : 0;
  let viewsPerHour = Number((v / ageHours).toFixed(1));
  let deltaViewsPerHour = null;
  let acceleration = null;

  if (prevSnapshot && prevSnapshot.capturedAt) {
    const prevMs = Date.parse(prevSnapshot.capturedAt);
    const dtHours = Number.isFinite(prevMs) ? (nowMs - prevMs) / 3_600_000 : 0;
    if (dtHours >= 0.05) {
      const prevViews = Number(prevSnapshot.views ?? prevSnapshot.stats?.views ?? 0);
      const dv = Math.max(0, v - prevViews);
      deltaViewsPerHour = Number((dv / dtHours).toFixed(1));
      const prevRate = Number(prevSnapshot.deltaViewsPerHour ?? prevSnapshot.viewsPerHour ?? 0);
      acceleration = Number(((deltaViewsPerHour - prevRate) / dtHours).toFixed(1));
      viewsPerHour = Number(((viewsPerHour * 0.4) + (deltaViewsPerHour * 0.6)).toFixed(1));
    }
  }

  const effectiveRate = deltaViewsPerHour !== null ? Math.max(viewsPerHour, deltaViewsPerHour) : viewsPerHour;
  const rawScore = Math.log10(effectiveRate + 1) * 24 + Math.min(25, engagementRate * 2.5) + (acceleration > 50 ? 10 : 0);
  const velocityScore = Math.max(0, Math.min(100, Math.round(rawScore)));

  let breakout = 'steady';
  if (velocityScore >= 80 || (deltaViewsPerHour !== null && deltaViewsPerHour >= 1000)) breakout = 'viral';
  else if (velocityScore >= 58 || (acceleration !== null && acceleration > 20)) breakout = 'rising';
  else if (acceleration !== null && acceleration < -25) breakout = 'cooling';

  return {
    ageHours: Number(ageHours.toFixed(2)),
    viewsPerHour,
    deltaViewsPerHour,
    acceleration,
    engagementRate,
    weightedEngagements: Math.round(weightedEngagements),
    velocityScore,
    breakout,
    followers: Math.max(0, Number(followers || 0)),
    stars: Math.max(0, Number(stars || 0)),
  };
}

/**
 * Time-Series Entity Tracker: records timestamped snapshots for posts, accounts,
 * videos, or repositories and computes longitudinal deltas, velocity, and breakout alerts.
 */
export function createTimeSeriesTracker({ filePath = null, maxSnapshotsPerEntity = 200 } = {}) {
  let entities = {}; // { [entityKey]: { id, label, platform, entityType, url, snapshots: [] } }

  function load() {
    if (!filePath || !fs.existsSync(filePath)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (parsed && typeof parsed === 'object') entities = parsed;
    } catch {
      entities = {};
    }
  }

  function save() {
    if (!filePath) return;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
    fs.writeFileSync(tmp, JSON.stringify(entities, null, 2));
    fs.renameSync(tmp, filePath);
  }

  load();

  function diffSnapshots(prev, curr) {
    if (!prev || !curr) return {};
    const keys = new Set([...Object.keys(prev.metrics || {}), ...Object.keys(curr.metrics || {})]);
    const deltas = {};
    for (const k of keys) {
      const a = Number(prev.metrics?.[k] || 0);
      const b = Number(curr.metrics?.[k] || 0);
      const diff = b - a;
      const pct = a > 0 ? Number(((diff / a) * 100).toFixed(1)) : b > 0 ? 100 : 0;
      deltas[k] = { prev: a, curr: b, delta: diff, pct };
    }
    return deltas;
  }

  return {
    recordSnapshot({
      entityId,
      label = '',
      platform = 'generic',
      entityType = 'post',
      url = '',
      publishedAt = '',
      metrics = {},
      capturedAt = new Date().toISOString(),
    }) {
      const id = String(entityId || '').trim();
      if (!id) throw new Error('entityId is required.');
      if (!entities[id]) {
        entities[id] = {
          id,
          label: label || id,
          platform,
          entityType,
          url,
          publishedAt,
          snapshots: [],
        };
      }
      const ent = entities[id];
      if (label) ent.label = label;
      if (url) ent.url = url;
      const prev = ent.snapshots.length > 0 ? ent.snapshots[ent.snapshots.length - 1] : null;
      const cleanMetrics = {};
      for (const [k, v] of Object.entries(metrics || {})) {
        const n = Number(v);
        if (Number.isFinite(n)) cleanMetrics[k] = n;
      }
      const velocity = computeVelocityMetrics({
        ...cleanMetrics,
        publishedAt: publishedAt || ent.publishedAt,
        prevSnapshot: prev
          ? {
              capturedAt: prev.capturedAt,
              views: prev.metrics?.views ?? 0,
              viewsPerHour: prev.velocity?.viewsPerHour ?? 0,
              deltaViewsPerHour: prev.velocity?.deltaViewsPerHour ?? null,
            }
          : null,
        capturedAt,
      });

      const snap = { capturedAt, metrics: cleanMetrics, velocity };
      ent.snapshots.push(snap);
      if (ent.snapshots.length > maxSnapshotsPerEntity) {
        ent.snapshots = ent.snapshots.slice(-maxSnapshotsPerEntity);
      }
      save();
      return {
        entity: { id: ent.id, label: ent.label, platform: ent.platform, entityType: ent.entityType, url: ent.url },
        snapshot: snap,
        deltas: diffSnapshots(prev, snap),
        snapshotCount: ent.snapshots.length,
      };
    },

    getSeries(entityId) {
      const ent = entities[String(entityId || '')];
      if (!ent) return null;
      const snaps = ent.snapshots;
      const latest = snaps[snaps.length - 1] || null;
      const first = snaps[0] || null;
      const prev = snaps.length >= 2 ? snaps[snaps.length - 2] : null;
      return {
        ...ent,
        latest,
        totalGrowth: diffSnapshots(first, latest),
        lastIntervalGrowth: diffSnapshots(prev, latest),
      };
    },

    listEntities() {
      return Object.values(entities).map((ent) => {
        const latest = ent.snapshots[ent.snapshots.length - 1] || null;
        const prev = ent.snapshots.length >= 2 ? ent.snapshots[ent.snapshots.length - 2] : null;
        return {
          id: ent.id,
          label: ent.label,
          platform: ent.platform,
          entityType: ent.entityType,
          url: ent.url,
          snapshotCount: ent.snapshots.length,
          latestCapturedAt: latest?.capturedAt || '',
          latestMetrics: latest?.metrics || {},
          velocity: latest?.velocity || null,
          lastDeltas: diffSnapshots(prev, latest),
          snapshots: ent.snapshots,
        };
      });
    },

    deleteEntity(entityId) {
      const id = String(entityId || '');
      if (!entities[id]) return false;
      delete entities[id];
      save();
      return true;
    },

    diffSnapshots,
  };
}

/**
 * Deterministic Layer-1 content nuance / polarization detector (EN + ES).
 */
const POLARIZATION_RULES = [
  { re: /\b(everyone|nobody|always|never|scam|worthless|impossible|100%|dead forever)\b/gi, label: 'Absolute / polarizing framing' },
  { re: /\b(todos|todas|nadie|siempre|nunca|jam[aá]s|estafa|basura|imposible)\b/gi, label: 'Absolute framing (ES)' },
];

export function analyzeContentNuance({ text = '', title = '', url = '' } = {}) {
  const clean = `${String(title || '')} ${String(text || '')}`.replace(/\s+/g, ' ').trim();
  const signals = [];
  for (const r of POLARIZATION_RULES) {
    const m = clean.match(r.re);
    if (m && m.length > 0) {
      signals.push({ label: r.label, matches: [...new Set(m.map((s) => s.toLowerCase()))].slice(0, 5) });
    }
  }
  return {
    trust: 'untrusted_web_content',
    neverAutoPosted: true,
    url: String(url || ''),
    polarizationScore: Math.min(100, signals.reduce((acc, s) => acc + s.matches.length * 20, 0)),
    signals,
  };
}
