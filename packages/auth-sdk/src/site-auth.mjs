/**
 * @agentmine/auth-sdk/site-auth — Zero-Dependency Built-in Local Site Auth Store
 *
 * Allows any @agentmine/framework app to run completely self-contained user accounts
 * (scrypt salted password hashing + SHA-256 hashed HttpOnly session cookies) OR switch
 * cleanly to shared `auth.agentmine.org` SSO from the Admin Settings panel.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { normalizeEmail, ROLES, SESSION_TTL_SEC } from './index.mjs';

export const SITE_SESSION_COOKIE_NAME = 'am_site_session';

function hashPasswordScrypt(password, saltHex = crypto.randomBytes(16).toString('hex')) {
  const derived = crypto.scryptSync(String(password), saltHex, 32).toString('hex');
  return `scrypt$${saltHex}$${derived}`;
}

function verifyPasswordScrypt(password, storedHash) {
  const parts = String(storedHash || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, saltHex, expectedHex] = parts;
  const actualBuf = crypto.scryptSync(String(password), saltHex, 32);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function hashToken(raw) {
  return crypto.createHash('sha256').update(String(raw || '')).digest('hex');
}

export function createSiteAuthStore({ filePath = null, ttlSec = SESSION_TTL_SEC } = {}) {
  let state = { users: [], sessions: [] };

  function load() {
    if (!filePath || !fs.existsSync(filePath)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (parsed && Array.isArray(parsed.users) && Array.isArray(parsed.sessions)) {
        state = parsed;
      }
    } catch {
      state = { users: [], sessions: [] };
    }
  }

  function save() {
    if (!filePath) return;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, filePath);
  }

  load();

  function issueSession(user) {
    const rawToken = `am_site_${crypto.randomBytes(24).toString('hex')}`;
    const now = Date.now();
    state.sessions = state.sessions.filter((s) => s.expiresAt > now).slice(-500);
    state.sessions.push({
      tokenHash: hashToken(rawToken),
      userId: user.id,
      createdAt: now,
      expiresAt: now + ttlSec * 1000,
    });
    save();
    return rawToken;
  }

  function sanitizeUser(u) {
    return {
      id: u.id,
      email: u.email,
      name: u.name,
      role: u.role,
      ownerId: u.ownerId,
      createdAt: u.createdAt,
    };
  }

  return {
    userCount() {
      return state.users.length;
    },

    listUsers() {
      return state.users.map(sanitizeUser);
    },

    register({ email, password, name = '', role = null } = {}) {
      const cleanEmail = normalizeEmail(email);
      if (!cleanEmail) throw new Error('Valid email address is required.');
      const pass = String(password || '');
      if (pass.length < 8) throw new Error('Password must be at least 8 characters.');
      if (state.users.some((u) => u.email === cleanEmail)) {
        throw new Error('An account with this email already exists.');
      }
      const isFirst = state.users.length === 0;
      const assignedRole = role && Object.values(ROLES).includes(role) ? role : (isFirst ? ROLES.OWNER : ROLES.OPERATOR);
      const id = `usr_${crypto.randomBytes(6).toString('hex')}`;
      const user = {
        id,
        email: cleanEmail,
        name: String(name || cleanEmail.split('@')[0]).trim().slice(0, 60),
        role: assignedRole,
        ownerId: isFirst ? 'owner:founder' : `owner:${id}`,
        passwordHash: hashPasswordScrypt(pass),
        createdAt: new Date().toISOString(),
      };
      state.users.push(user);
      const token = issueSession(user);
      return { user: sanitizeUser(user), token };
    },

    login({ email, password } = {}) {
      const cleanEmail = normalizeEmail(email);
      const user = state.users.find((u) => u.email === cleanEmail);
      if (!user || !verifyPasswordScrypt(password, user.passwordHash)) {
        throw new Error('Invalid email or password.');
      }
      const token = issueSession(user);
      return { user: sanitizeUser(user), token };
    },

    verifySession(rawToken) {
      const token = String(rawToken || '').trim();
      if (!token.startsWith('am_site_')) return null;
      const digest = hashToken(token);
      const now = Date.now();
      const sess = state.sessions.find((s) => s.tokenHash === digest && s.expiresAt > now);
      if (!sess) return null;
      const user = state.users.find((u) => u.id === sess.userId);
      return user ? sanitizeUser(user) : null;
    },

    logout(rawToken) {
      const digest = hashToken(String(rawToken || '').trim());
      const before = state.sessions.length;
      state.sessions = state.sessions.filter((s) => s.tokenHash !== digest);
      if (state.sessions.length !== before) save();
      return state.sessions.length !== before;
    },
  };
}
