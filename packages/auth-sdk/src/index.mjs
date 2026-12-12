/**
 * @agentmine/auth-sdk — Universal Layer-1 ($0) Auth, SSO, QA-Bot Isolation,
 * RBAC & Closed-Vocabulary Mode State Machine for Node.js and Cloudflare Workers.
 *
 * Extracted from agentmine-auth, agentmine-browser-bridge, agentmine-content-desk,
 * cycle-options-studio, and agentmine-models.
 */

export const SESSION_COOKIE_NAME = 'am_session';
export const QA_COOKIE_NAME = 'am_qa_session';
export const DEFAULT_AUTH_ORIGIN = 'https://auth.agentmine.org';
export const DEFAULT_OWNER_ID = 'owner:founder';
export const QA_OWNER_ID = 'owner:qa-bot';
export const SESSION_TTL_SEC = 30 * 24 * 60 * 60;

export const CAPABILITIES = Object.freeze({
  READ: 'read',
  WRITE: 'write',
  DELETE: 'delete',
  BULK_MUTATE: 'bulk_mutate',
  APPROVE: 'approve',
  PUBLISH: 'publish',
  MANAGE_KEYS: 'manage_keys',
  MANAGE_POLICIES: 'manage_policies',
  MANAGE_MEMBERS: 'manage_members',
  LIST_TABS: 'list_tabs',
  READ_SNAPSHOT: 'read_snapshot',
  ANALYZE_NUANCE: 'analyze_nuance',
  SCROLL_NAV: 'scroll_nav',
  FILL_DRAFT: 'fill_draft',
  ACT_CLICK: 'act_click',
  DOWNLOAD: 'download',
  CAPTURE_SECRET: 'capture_secret',
  REQUEST_HUMAN_STEP: 'request_human_step',
  MANAGE_BUDGETS: 'manage_budgets',
});

export const ROLES = Object.freeze({
  VIEWER: 'viewer',
  ANALYST: 'analyst',
  DRAFTER: 'drafter',
  OPERATOR: 'operator',
  PUBLISHER: 'publisher',
  RISK_MANAGER: 'risk_manager',
  ADMIN: 'admin',
  OWNER: 'owner',
});

export const ROLE_CAPABILITIES = Object.freeze({
  viewer: [
    CAPABILITIES.READ,
    CAPABILITIES.LIST_TABS,
    CAPABILITIES.READ_SNAPSHOT,
    CAPABILITIES.ANALYZE_NUANCE,
    CAPABILITIES.SCROLL_NAV,
  ],
  analyst: [
    CAPABILITIES.READ,
    CAPABILITIES.LIST_TABS,
    CAPABILITIES.READ_SNAPSHOT,
    CAPABILITIES.ANALYZE_NUANCE,
    CAPABILITIES.SCROLL_NAV,
  ],
  drafter: [
    CAPABILITIES.READ,
    CAPABILITIES.WRITE,
    CAPABILITIES.LIST_TABS,
    CAPABILITIES.READ_SNAPSHOT,
    CAPABILITIES.ANALYZE_NUANCE,
    CAPABILITIES.SCROLL_NAV,
    CAPABILITIES.FILL_DRAFT,
    CAPABILITIES.REQUEST_HUMAN_STEP,
  ],
  operator: [
    CAPABILITIES.READ,
    CAPABILITIES.WRITE,
    CAPABILITIES.DELETE,
    CAPABILITIES.BULK_MUTATE,
    CAPABILITIES.LIST_TABS,
    CAPABILITIES.READ_SNAPSHOT,
    CAPABILITIES.ANALYZE_NUANCE,
    CAPABILITIES.SCROLL_NAV,
    CAPABILITIES.FILL_DRAFT,
    CAPABILITIES.ACT_CLICK,
    CAPABILITIES.DOWNLOAD,
    CAPABILITIES.REQUEST_HUMAN_STEP,
  ],
  publisher: [
    CAPABILITIES.READ,
    CAPABILITIES.WRITE,
    CAPABILITIES.PUBLISH,
    CAPABILITIES.LIST_TABS,
    CAPABILITIES.READ_SNAPSHOT,
    CAPABILITIES.ANALYZE_NUANCE,
    CAPABILITIES.SCROLL_NAV,
    CAPABILITIES.FILL_DRAFT,
    CAPABILITIES.ACT_CLICK,
    CAPABILITIES.DOWNLOAD,
    CAPABILITIES.REQUEST_HUMAN_STEP,
  ],
  risk_manager: [
    CAPABILITIES.READ,
    CAPABILITIES.APPROVE,
    CAPABILITIES.MANAGE_POLICIES,
    CAPABILITIES.MANAGE_BUDGETS,
  ],
  admin: Object.values(CAPABILITIES),
  owner: Object.values(CAPABILITIES),
});

export const CLOSED_VOCABULARY = Object.freeze({
  signIn: 'Sign In',
  signOut: 'Sign Out',
  createWorkspace: 'Create Workspace',
  joinWorkspace: 'Join Workspace',
  addWorkspace: '+ Add Workspace...',
  modeCloud: 'Cloud',
  modeLocal: 'Local',
  modeSignedOut: 'Signed Out',
  switchMode: 'Switch Mode',
  account: 'Account',
  manageAccount: 'Manage Account',
  savedOnBrowser: 'Saved on This Browser',
  yourWorkspaces: 'Your Workspaces',
});

export { createSiteAuthStore, SITE_SESSION_COOKIE_NAME } from './site-auth.mjs';

export const CONNECTION_MODES = Object.freeze({
  SIGNED_OUT: 'signed_out',
  CLOUD: 'cloud',
  LOCAL: 'local',
});

const SUBTLE = globalThis.crypto?.subtle;

export function randomHex(bytes = 24) {
  const buf = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function base64UrlEncode(bytes) {
  let str = '';
  for (let i = 0; i < bytes.length; i += 1) str += String.fromCharCode(bytes[i]);
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export async function sha256Hex(input) {
  const data = new TextEncoder().encode(String(input ?? ''));
  const digest = await SUBTLE.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function pkceChallengeS256(verifier) {
  const data = new TextEncoder().encode(String(verifier || ''));
  const digest = await SUBTLE.digest('SHA-256', data);
  return base64UrlEncode(new Uint8Array(digest));
}

export function generateSessionToken(prefix = 'am_ses_') {
  const raw = `${prefix}${randomHex(24)}`;
  const masked = `${raw.slice(0, prefix.length + 6)}••••${raw.slice(-4)}`;
  return { raw, masked };
}

export function timingSafeEqualStr(a, b) {
  const strA = String(a || '');
  const strB = String(b || '');
  if (!strA || strA.length !== strB.length) return false;
  let diff = 0;
  for (let i = 0; i < strA.length; i += 1) {
    diff |= strA.charCodeAt(i) ^ strB.charCodeAt(i);
  }
  return diff === 0;
}

export function normalizeEmail(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s) || s.length > 254) return '';
  return s;
}

export function isTrustedOrigin(origin, { allowedDomains = ['agentmine.org'], allowExtensions = true } = {}) {
  const val = String(origin || '').trim();
  if (!val) return false;
  if (allowExtensions && val.startsWith('chrome-extension://')) return true;
  try {
    const u = new URL(val);
    if ((u.protocol === 'http:' || u.protocol === 'https:') && (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]')) {
      return true;
    }
    if (u.protocol === 'https:') {
      const host = u.hostname.toLowerCase();
      return allowedDomains.some((d) => {
        const clean = String(d || '').toLowerCase();
        return host === clean || host.endsWith(`.${clean}`);
      });
    }
    return false;
  } catch {
    return false;
  }
}

export function sanitizeRedirectUrl(raw, fallback = '/', opts = {}) {
  const val = String(raw || '').trim();
  if (!val || /[\r\n\t\0]/.test(val)) return fallback;
  if (val.startsWith('/') && !val.startsWith('//') && !val.startsWith('/\\')) return val;
  try {
    const u = new URL(val);
    if (isTrustedOrigin(u.origin, { ...opts, allowExtensions: false })) return u.toString();
  } catch {
    // invalid URL
  }
  return fallback;
}

export function parseCookies(cookieHeader = '') {
  const out = {};
  for (const part of String(cookieHeader || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) {
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
  }
  return out;
}

function getHeader(req, name) {
  if (!req?.headers) return '';
  if (typeof req.headers.get === 'function') return String(req.headers.get(name) || '');
  return String(req.headers[name.toLowerCase()] || req.headers[name] || '');
}

export function extractSessionToken(req, { cookieName = SESSION_COOKIE_NAME, tokenPrefix = 'am_ses_' } = {}) {
  const auth = getHeader(req, 'authorization').trim();
  const m = /^Bearer\s+(.+)$/i.exec(auth);
  if (m && m[1].trim().startsWith(tokenPrefix)) return m[1].trim();
  const cookies = parseCookies(getHeader(req, 'cookie'));
  const c = String(cookies[cookieName] || '').trim();
  if (c.startsWith(tokenPrefix)) return c;
  return '';
}

export function buildSessionCookie(token, {
  cookieName = SESSION_COOKIE_NAME,
  hostname = 'auth.agentmine.org',
  rootDomain = 'agentmine.org',
  ttlSec = SESSION_TTL_SEC,
  clear = false,
} = {}) {
  const host = String(hostname || '').toLowerCase();
  const isProd = host === rootDomain || host.endsWith(`.${rootDomain}`);
  const parts = [
    `${cookieName}=${clear ? '' : encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${clear ? 0 : ttlSec}`,
  ];
  if (isProd) {
    parts.push(`Domain=.${rootDomain}`);
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function buildCorsHeaders(req, {
  allowedDomains = ['agentmine.org'],
  extraHeaders = [],
  fallbackOrigin = 'https://agentmine.org',
} = {}) {
  const origin = getHeader(req, 'origin');
  const trusted = isTrustedOrigin(origin, { allowedDomains });
  const headersList = ['Content-Type', 'Authorization', ...extraHeaders].join(',');
  if (trusted) {
    return {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': headersList,
      Vary: 'Origin',
    };
  }
  return {
    'Access-Control-Allow-Origin': fallbackOrigin,
    'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': headersList,
    Vary: 'Origin',
  };
}

export function isLocalHostHeader(hostHeader = '') {
  const raw = String(hostHeader || '').trim().toLowerCase();
  if (!raw) return true;
  if (raw.startsWith('[::1]')) return true;
  const host = raw.split(':')[0];
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

/**
 * Creates a unified principal resolver supporting:
 *  1) Isolated QA Account (`X-AgentMine-QA-Token`, Bearer, or `am_qa_session` cookie -> `owner:qa-bot`)
 *  2) Service / Agent Bearer Token
 *  3) Shared `.agentmine.org` SSO Session (`am_session` cookie or Bearer `am_ses_...`, verified with 60s cache)
 *  4) Frictionless localhost development mode (unless `requireAuthOnLocalhost: true`)
 */
export function createPrincipalResolver({
  authOrigin = DEFAULT_AUTH_ORIGIN,
  serviceToken = '',
  qaToken = '',
  defaultOwnerId = DEFAULT_OWNER_ID,
  qaOwnerId = QA_OWNER_ID,
  requireAuthOnLocalhost = false,
  sessionCacheTtlMs = 60_000,
  fetchImpl = globalThis.fetch,
  appName = 'AgentMine',
} = {}) {
  const sessionCache = new Map();
  const MAX_SESSION_CACHE = 500;
  const cleanAuthOrigin = String(authOrigin || DEFAULT_AUTH_ORIGIN).replace(/\/+$/, '');

  const ROLE_RANK = {
    viewer: 1,
    analyst: 2,
    drafter: 3,
    operator: 4,
    publisher: 4,
    risk_manager: 5,
    admin: 6,
    owner: 7,
  };

  function resolveEffectiveRole(baseRole, requestedRoleHeader) {
    const base = Object.prototype.hasOwnProperty.call(ROLE_CAPABILITIES, baseRole) ? baseRole : ROLES.VIEWER;
    if (!requestedRoleHeader || !Object.prototype.hasOwnProperty.call(ROLE_CAPABILITIES, requestedRoleHeader)) {
      return base;
    }
    // Security invariant: X-User-Role may ONLY downscope (e.g. Owner/Admin previewing Viewer), NEVER escalate!
    return (ROLE_RANK[requestedRoleHeader] || 0) <= (ROLE_RANK[base] || 0) ? requestedRoleHeader : base;
  }

  async function verifySsoSession(rawToken) {
    const token = String(rawToken || '').trim();
    if (!token.startsWith('am_ses_')) return null;
    const key = await sha256Hex(token);
    const cached = sessionCache.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.user;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetchImpl(`${cleanAuthOrigin}/api/v1/auth/me`, {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}` },
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const data = await res.json().catch(() => null);
      if (!data?.authenticated || !data?.user?.id) return null;
      if (sessionCache.size >= MAX_SESSION_CACHE) {
        const oldestKey = sessionCache.keys().next().value;
        if (oldestKey) sessionCache.delete(oldestKey);
      }
      sessionCache.set(key, { user: data.user, expiresAt: Date.now() + sessionCacheTtlMs });
      return data.user;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function resolvePrincipal(req) {
    const qaHeader = getHeader(req, 'x-agentmine-qa-token').trim();
    const authHeader = getHeader(req, 'authorization').trim();
    const roleHeader = getHeader(req, 'x-user-role').trim().toLowerCase();
    const cookies = parseCookies(getHeader(req, 'cookie'));

    const qaPrincipal = () => ({
      ok: true,
      ownerId: qaOwnerId,
      actor: 'qa:founder-bot',
      role: resolveEffectiveRole(ROLES.ADMIN, roleHeader),
      mode: 'qa_account',
      isQaAccount: true,
    });

    if (qaToken && qaHeader && timingSafeEqualStr(qaHeader, qaToken)) {
      return qaPrincipal();
    }

    if (authHeader.toLowerCase().startsWith('bearer ')) {
      const raw = authHeader.slice(7).trim();
      if (qaToken && timingSafeEqualStr(raw, qaToken)) return qaPrincipal();
      if (serviceToken && timingSafeEqualStr(raw, serviceToken)) {
        return {
          ok: true,
          ownerId: defaultOwnerId,
          actor: 'agent:bearer',
          role: resolveEffectiveRole(ROLES.ADMIN, roleHeader),
          mode: 'agent_token',
        };
      }
      if (raw.startsWith('am_ses_')) {
        const user = await verifySsoSession(raw);
        if (user) {
          return {
            ok: true,
            ownerId: user.ownerId || defaultOwnerId,
            actor: user.email || user.id,
            role: resolveEffectiveRole(user.role || ROLES.OWNER, roleHeader),
            user: { id: user.id, email: user.email || '', name: user.name || '' },
            sessionToken: raw,
            mode: 'agentmine_sso',
          };
        }
      }
      if (serviceToken) {
        return { ok: false, status: 401, error: 'Invalid Bearer token.' };
      }
    }

    if (qaToken && cookies[QA_COOKIE_NAME] && timingSafeEqualStr(cookies[QA_COOKIE_NAME], qaToken)) {
      return qaPrincipal();
    }

    if (cookies[SESSION_COOKIE_NAME]) {
      const user = await verifySsoSession(cookies[SESSION_COOKIE_NAME]);
      if (user) {
        return {
          ok: true,
          ownerId: user.ownerId || defaultOwnerId,
          actor: user.email || user.id,
          role: resolveEffectiveRole(user.role || ROLES.OWNER, roleHeader),
          user: { id: user.id, email: user.email || '', name: user.name || '' },
          sessionToken: cookies[SESSION_COOKIE_NAME],
          mode: 'agentmine_sso',
        };
      }
    }

    const hostHeader = getHeader(req, 'host');
    const isLocal = isLocalHostHeader(hostHeader);
    if (isLocal && !requireAuthOnLocalhost) {
      return {
        ok: true,
        ownerId: defaultOwnerId,
        actor: 'founder:local',
        role: resolveEffectiveRole(ROLES.OWNER, roleHeader),
        mode: 'local_owner',
      };
    }

    const host = hostHeader || 'agentmine.org';
    const proto = isLocal ? 'http' : 'https';
    const redirectTarget = `${proto}://${host}/`;
    return {
      ok: false,
      status: 401,
      authRequired: true,
      loginUrl: `${cleanAuthOrigin}/login?redirect=${encodeURIComponent(redirectTarget)}`,
      error: `${CLOSED_VOCABULARY.signIn} with your AgentMine Account to access ${appName}.`,
    };
  }

  return {
    resolvePrincipal,
    verifySsoSession,
    clearSessionCache() {
      sessionCache.clear();
    },
  };
}

export function normalizePrincipal(raw = null) {
  if (!raw || typeof raw !== 'object') {
    return {
      id: 'local-owner',
      name: 'Local Owner',
      role: ROLES.OWNER,
      capabilities: null,
      allowedDomains: null,
    };
  }
  const roleKey = String(raw.role || '').toLowerCase();
  const role = Object.prototype.hasOwnProperty.call(ROLE_CAPABILITIES, roleKey) ? roleKey : ROLES.VIEWER;
  const customCaps = Array.isArray(raw.capabilities) && raw.capabilities.length > 0
    ? raw.capabilities.filter((c) => Object.values(CAPABILITIES).includes(c))
    : null;
  const allowedDomains = Array.isArray(raw.allowedDomains) && raw.allowedDomains.length > 0
    ? raw.allowedDomains.map((d) => String(d).trim().toLowerCase()).filter(Boolean)
    : null;
  return {
    id: String(raw.id || raw.agentId || raw.actor || 'unknown').slice(0, 80),
    name: String(raw.name || raw.actor || raw.id || 'User').slice(0, 80),
    role,
    capabilities: customCaps,
    allowedDomains,
  };
}

export function getEffectiveCapabilities(principal) {
  const p = normalizePrincipal(principal);
  if (p.capabilities && p.capabilities.length > 0) return new Set(p.capabilities);
  return new Set(ROLE_CAPABILITIES[p.role] || ROLE_CAPABILITIES.viewer);
}

export function isDomainAllowedForPrincipal(hostname, principal) {
  const p = normalizePrincipal(principal);
  if (!p.allowedDomains || p.allowedDomains.length === 0) return true;
  const host = String(hostname || '').toLowerCase().trim();
  if (!host) return false;
  return p.allowedDomains.some((pattern) => {
    if (pattern === '*') return true;
    if (pattern.startsWith('*.')) {
      const suffix = pattern.slice(2);
      return host === suffix || host.endsWith(`.${suffix}`);
    }
    return host === pattern || host.endsWith(`.${pattern}`);
  });
}

export function authorizeAction({ principal, capability, hostname = '' } = {}) {
  const p = normalizePrincipal(principal);
  const caps = getEffectiveCapabilities(p);
  if (capability && !caps.has(capability)) {
    return {
      allowed: false,
      code: 'RBAC_CAPABILITY_DENIED',
      status: 403,
      requiredCapability: capability,
      principal: p,
      reason: `"${p.name}" (${p.role}) lacks permission "${capability}".`,
    };
  }
  if (hostname && !isDomainAllowedForPrincipal(hostname, p)) {
    return {
      allowed: false,
      code: 'RBAC_DOMAIN_DENIED',
      status: 403,
      requiredCapability: capability || null,
      principal: p,
      reason: `"${p.name}" (${p.role}) is not authorized on domain "${hostname}".`,
    };
  }
  return { allowed: true, code: null, status: 200, requiredCapability: capability || null, principal: p, reason: null };
}

/**
 * Enforces separation of duties (e.g., author/strategist cannot approve their own draft).
 */
export function assertNotSelfApproval({ authorActor, reviewerActor, allowOwnerOverride = false, reviewerRole = '' } = {}) {
  const a = String(authorActor || '').trim().toLowerCase();
  const r = String(reviewerActor || '').trim().toLowerCase();
  if (allowOwnerOverride && String(reviewerRole).toLowerCase() === ROLES.OWNER) {
    return { allowed: true };
  }
  if (a && r && a === r) {
    const err = new Error('Separation of duties: author cannot self-approve their own item.');
    err.statusCode = 403;
    err.code = 'SELF_APPROVAL_FORBIDDEN';
    throw err;
  }
  return { allowed: true };
}

/**
 * Deterministic, 1-tap reversible Closed-Vocabulary Connection Mode State Machine.
 * Guarantees zero ghost states and preserves saved workspaces across Cloud <-> Local toggles.
 */
export function createConnectionModeMachine({ initialMode = CONNECTION_MODES.SIGNED_OUT, workspaces = [] } = {}) {
  const state = {
    mode: Object.values(CONNECTION_MODES).includes(initialMode) ? initialMode : CONNECTION_MODES.SIGNED_OUT,
    user: null,
    workspaces: Array.isArray(workspaces) ? [...workspaces] : [],
    activeWorkspaceId: workspaces[0]?.id || null,
  };

  function snapshot() {
    const label =
      state.mode === CONNECTION_MODES.CLOUD
        ? CLOSED_VOCABULARY.modeCloud
        : state.mode === CONNECTION_MODES.LOCAL
          ? CLOSED_VOCABULARY.modeLocal
          : CLOSED_VOCABULARY.modeSignedOut;
    return {
      mode: state.mode,
      modeLabel: label,
      user: state.user ? { ...state.user } : null,
      workspaces: state.workspaces.map((w) => ({ ...w })),
      activeWorkspaceId: state.activeWorkspaceId,
      workspacesHeading: state.user ? CLOSED_VOCABULARY.yourWorkspaces : CLOSED_VOCABULARY.savedOnBrowser,
      canCreateCloudWorkspace: Boolean(state.user),
    };
  }

  return {
    getState: snapshot,
    signIn(user, workspacesList = null) {
      if (!user || !user.id) throw new Error('Valid user object required to Sign In.');
      state.user = { id: user.id, email: user.email || '', name: user.name || '' };
      if (Array.isArray(workspacesList)) {
        state.workspaces = workspacesList.map((w) => ({ ...w }));
        if (!state.workspaces.some((w) => w.id === state.activeWorkspaceId)) {
          state.activeWorkspaceId = state.workspaces[0]?.id || null;
        }
      }
      state.mode = CONNECTION_MODES.CLOUD;
      return snapshot();
    },
    switchToLocal() {
      // Preserves saved workspaces non-destructively
      state.mode = CONNECTION_MODES.LOCAL;
      return snapshot();
    },
    switchToCloud() {
      if (state.user || state.workspaces.length > 0) {
        state.mode = CONNECTION_MODES.CLOUD;
      } else {
        state.mode = CONNECTION_MODES.SIGNED_OUT;
      }
      return snapshot();
    },
    signOut() {
      // Zero ghost states: always returns cleanly to Signed Out start screen
      state.user = null;
      state.mode = CONNECTION_MODES.SIGNED_OUT;
      return snapshot();
    },
    selectWorkspace(id) {
      if (state.workspaces.some((w) => w.id === id)) {
        state.activeWorkspaceId = id;
      }
      return snapshot();
    },
  };
}
