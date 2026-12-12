/**
 * @agentmine/secrets-local — Zero-Exposure Layer-1 ($0) Secret Storage,
 * AES-256-GCM Envelope Encryption, Host-Pinning Policy, BYOK Key Store & Redactor.
 *
 * Extracted from antigravity-secret-vault, agentmine-browser-bridge/vault-writer,
 * agentmine-content-desk/db, and shortforge-studio/credentials-store.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_KEY_PROVIDERS = Object.freeze([
  { id: 'gemini', label: 'Gemini', envKeys: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'], hosts: ['generativelanguage.googleapis.com'] },
  { id: 'openai', label: 'OpenAI', envKeys: ['OPENAI_API_KEY'], hosts: ['api.openai.com'] },
  { id: 'anthropic', label: 'Anthropic', envKeys: ['ANTHROPIC_API_KEY'], hosts: ['api.anthropic.com'] },
  { id: 'deepseek', label: 'DeepSeek', envKeys: ['DEEPSEEK_API_KEY'], hosts: ['api.deepseek.com'] },
  { id: 'groq', label: 'Groq', envKeys: ['GROQ_API_KEY'], hosts: ['api.groq.com'] },
  { id: 'openrouter', label: 'OpenRouter', envKeys: ['OPENROUTER_API_KEY'], hosts: ['openrouter.ai'] },
  { id: 'fal', label: 'fal.ai', envKeys: ['FAL_KEY', 'FAL_API_KEY'], hosts: ['queue.fal.run', 'fal.run', 'api.fal.ai'] },
  { id: 'deepgram', label: 'Deepgram', envKeys: ['DEEPGRAM_API_KEY'], hosts: ['api.deepgram.com'] },
]);

export const KNOWN_PROVIDER_HOSTS = Object.freeze({
  GEMINI_API_KEY: ['generativelanguage.googleapis.com'],
  GOOGLE_API_KEY: ['generativelanguage.googleapis.com'],
  OPENAI_API_KEY: ['api.openai.com'],
  ANTHROPIC_API_KEY: ['api.anthropic.com'],
  DEEPSEEK_API_KEY: ['api.deepseek.com'],
  GROQ_API_KEY: ['api.groq.com'],
  OPENROUTER_API_KEY: ['openrouter.ai'],
  FAL_KEY: ['queue.fal.run', 'fal.run', 'api.fal.ai'],
  DEEPGRAM_API_KEY: ['api.deepgram.com'],
  GITHUB_TOKEN: ['api.github.com'],
  CLOUDFLARE_API_TOKEN: ['api.cloudflare.com'],
  STRIPE_API_KEY: ['api.stripe.com'],
});

export function validateSecretName(name) {
  const s = String(name || '').trim();
  if (!/^[A-Za-z][A-Za-z0-9_]{1,63}$/.test(s)) {
    throw new Error(`Invalid secret name "${s}". Must match /^[A-Za-z][A-Za-z0-9_]{1,63}$/.`);
  }
  return s;
}

export function maskSecret(value) {
  const str = String(value ?? '').trim();
  if (!str) return '';
  if (str.length <= 8) return '••••••••';
  return `${str.slice(0, 4)}••••${str.slice(-4)}`;
}

export function loadOrCreateMasterKey(masterKeyPath) {
  if (!masterKeyPath) throw new Error('masterKeyPath is required.');
  if (fs.existsSync(masterKeyPath)) {
    const raw = fs.readFileSync(masterKeyPath, 'utf8').trim();
    const buf = Buffer.from(raw, 'hex');
    if (buf.length === 32 && /^[0-9a-f]{64}$/i.test(raw)) return buf;
    throw new Error(`Corrupt master key at "${masterKeyPath}" (expected 64-char hex / 32 bytes).`);
  }
  fs.mkdirSync(path.dirname(masterKeyPath), { recursive: true });
  const key = crypto.randomBytes(32);
  const tmp = `${masterKeyPath}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
  fs.writeFileSync(tmp, `${key.toString('hex')}\n`, { mode: 0o600 });
  fs.renameSync(tmp, masterKeyPath);
  try {
    fs.chmodSync(masterKeyPath, 0o600);
  } catch {}
  return key;
}

export function encryptSecretValue(plaintext, masterKey, aadLabel = 'agentmine:v2') {
  const key = Buffer.isBuffer(masterKey) ? masterKey : Buffer.from(String(masterKey || ''), 'hex');
  if (key.length !== 32) throw new Error('Master key must be 32 bytes (256-bit).');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(String(aadLabel), 'utf8'));
  const encrypted = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    v: 2,
    alg: 'aes-256-gcm',
    aad: String(aadLabel),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ct: encrypted.toString('base64'),
  };
}

export function decryptSecretValue(envelope, masterKey, expectedAad = null) {
  if (!envelope || typeof envelope !== 'object' || !envelope.iv || !envelope.tag || !envelope.ct) {
    throw new Error('Invalid encrypted secret envelope.');
  }
  const key = Buffer.isBuffer(masterKey) ? masterKey : Buffer.from(String(masterKey || ''), 'hex');
  if (key.length !== 32) throw new Error('Master key must be 32 bytes (256-bit).');
  const iv = Buffer.from(envelope.iv, 'base64');
  const tag = Buffer.from(envelope.tag, 'base64');
  if (iv.length !== 12) throw new Error('Invalid AES-GCM IV length (expected 12 bytes).');
  if (tag.length !== 16) throw new Error('Invalid AES-GCM auth tag length (expected 16 bytes).');
  const aad = expectedAad || envelope.aad || 'agentmine:v2';
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(String(aad), 'utf8'));
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(envelope.ct, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

/**
 * Host-pinning policy: rejects overly broad wildcards like "*", "*.com", "*.org", "*.io",
 * leading/trailing dots, consecutive dots, and invalid hostname characters.
 */
export function normalizeHostPattern(raw) {
  let s = String(raw || '').trim().toLowerCase();
  if (!s) return null;
  if (s.includes('://')) {
    try {
      s = new URL(s).hostname.toLowerCase();
    } catch {
      return null;
    }
  } else {
    s = s.split('/')[0].split('?')[0].split('#')[0].split(':')[0];
  }
  if (!s || s === '*' || s === '*.*' || s.includes('..')) return null;
  if (s.startsWith('*.')) {
    const rest = s.slice(2);
    if (rest.includes('*') || rest.startsWith('.') || rest.endsWith('.')) return null;
    const labels = rest.split('.').filter(Boolean);
    if (labels.length < 2) return null; // Rejects *.com, *.org, etc.
    if (!/^[a-z0-9.-]+$/.test(rest)) return null;
    return `*.${rest}`;
  }
  if (s.includes('*') || s.startsWith('.') || s.endsWith('.')) return null;
  const labels = s.split('.').filter(Boolean);
  if (labels.length < 2 && s !== 'localhost') return null;
  if (!/^[a-z0-9.-]+$/.test(s)) return null;
  return s;
}

export function suggestAllowedHosts(secretName) {
  const upper = String(secretName || '').trim().toUpperCase();
  return [...(KNOWN_PROVIDER_HOSTS[upper] || [])];
}

export function isHostAllowed(hostname, allowedHosts = []) {
  const host = normalizeHostPattern(hostname);
  if (!host || host.startsWith('*.') || !Array.isArray(allowedHosts) || allowedHosts.length === 0) return false;
  return allowedHosts.some((rawPat) => {
    const pat = normalizeHostPattern(rawPat);
    if (!pat) return false;
    if (pat.startsWith('*.')) {
      const suffix = pat.slice(2);
      return host.endsWith(`.${suffix}`) && host.length > suffix.length + 1;
    }
    return host === pat;
  });
}

/**
 * Checks whether pattern `candidate` is strictly equal to or narrower than `configured`.
 * Prevents privilege escalation such as requesting `*.openai.com` when only `sub.openai.com` is allowed.
 */
function isPatternSubsetOf(candidate, configured) {
  if (!candidate || !configured) return false;
  if (candidate === configured) return true;
  if (configured.startsWith('*.')) {
    const cfgSuffix = configured.slice(2);
    if (candidate.startsWith('*.')) {
      const candSuffix = candidate.slice(2);
      return candSuffix === cfgSuffix || candSuffix.endsWith(`.${cfgSuffix}`);
    }
    return candidate.endsWith(`.${cfgSuffix}`) && candidate.length > cfgSuffix.length + 1;
  }
  // Exact configured host can NEVER be widened to a wildcard or different host
  return false;
}

/**
 * Monotonic intersection: only allows keeping or narrowing host permissions, never widening.
 */
export function narrowAllowedHosts(configuredHosts = [], requestedHosts = []) {
  const cleanConfig = [...new Set((configuredHosts || []).map(normalizeHostPattern).filter(Boolean))];
  if (!Array.isArray(requestedHosts) || requestedHosts.length === 0) return cleanConfig;
  const narrowed = requestedHosts
    .map(normalizeHostPattern)
    .filter((cand) => cand && cleanConfig.some((cfg) => isPatternSubsetOf(cand, cfg)));
  return [...new Set(narrowed)];
}

/**
 * Redacts raw secrets (and optionally URL-encoded / Base64-encoded variants) from logs & outputs.
 */
export function redactSecretsFromText(text, secrets = [], { includeEncoded = true, replacement = '[REDACTED]' } = {}) {
  let out = String(text ?? '');
  const needles = new Set();
  for (const raw of secrets || []) {
    const val = String(raw || '').trim();
    if (val.length < 6) continue;
    needles.add(val);
    if (includeEncoded) {
      const urlEnc = encodeURIComponent(val);
      if (urlEnc !== val) needles.add(urlEnc);
      const b64 = Buffer.from(val, 'utf8').toString('base64');
      if (b64.length >= 8) needles.add(b64);
    }
  }
  // Sort longest first so substring collisions don't leave fragments behind
  const sorted = [...needles].sort((a, b) => b.length - a.length);
  for (const needle of sorted) {
    if (out.includes(needle)) {
      out = out.split(needle).join(replacement);
    }
  }
  return out;
}

export function loadEnvFileKeys(filePath = path.join(os.homedir(), '.secrets', '.env'), allowedKeys = null) {
  const found = {};
  try {
    if (!filePath || !fs.existsSync(filePath)) return found;
    const allowSet = Array.isArray(allowedKeys) ? new Set(allowedKeys) : null;
    const raw = fs.readFileSync(filePath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const m = /^(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)$/.exec(trimmed);
      if (!m) continue;
      const key = m[1];
      if (allowSet && !allowSet.has(key)) continue;
      let val = m[2].trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (val) found[key] = val;
    }
  } catch {
    // ignore unreadable fallback file
  }
  return found;
}

/**
 * Multi-owner encrypted BYOK provider key store with atomic 0600 file persistence,
 * master-key rotation, host-pinning assertion, environment fallback, and zero raw-secret leakage.
 */
export function createEncryptedKeyStore({
  filePath = null,
  masterKeyPath = null,
  providers = DEFAULT_KEY_PROVIDERS,
  env = process.env,
  envFallbackFile = null,
} = {}) {
  const providerList = Array.isArray(providers) ? providers : DEFAULT_KEY_PROVIDERS;
  const providerMap = new Map(providerList.map((p) => [p.id, p]));
  let masterKey = masterKeyPath
    ? loadOrCreateMasterKey(masterKeyPath)
    : crypto.randomBytes(32);

  let records = {}; // { [ownerId]: { [providerId]: { envelope, masked, updatedAt, allowedHosts } } }

  function load() {
    if (!filePath || !fs.existsSync(filePath)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (parsed && typeof parsed === 'object') records = parsed;
    } catch {
      records = {};
    }
  }

  function save() {
    if (!filePath) return;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
    fs.writeFileSync(tmp, JSON.stringify(records, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, filePath);
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {}
  }

  load();

  function getEnvFallback(providerId) {
    const def = providerMap.get(providerId);
    if (!def) return '';
    for (const k of def.envKeys || []) {
      const direct = String(env?.[k] || '').trim();
      if (direct) return direct;
    }
    if (envFallbackFile) {
      const fallback = loadEnvFileKeys(envFallbackFile, def.envKeys || []);
      for (const k of def.envKeys || []) {
        if (fallback[k]) return fallback[k];
      }
    }
    return '';
  }

  return {
    listProviders() {
      return providerList.map(({ id, label, hosts }) => ({ id, label, hosts: [...(hosts || [])] }));
    },
    setKey({ ownerId = 'owner:founder', providerId, apiKey, allowedHosts = null } = {}) {
      const def = providerMap.get(providerId);
      if (!def) throw new Error(`Unknown provider "${providerId}".`);
      const clean = String(apiKey || '').trim();
      if (clean.length < 6) throw new Error('API key is too short.');
      const aad = `agentmine-key:v2:${ownerId}:${providerId}`;
      const envelope = encryptSecretValue(clean, masterKey, aad);
      const hosts = Array.isArray(allowedHosts)
        ? allowedHosts.map(normalizeHostPattern).filter(Boolean)
        : [...(def.hosts || [])];
      if (!records[ownerId]) records[ownerId] = {};
      records[ownerId][providerId] = {
        envelope,
        masked: maskSecret(clean),
        allowedHosts: hosts,
        updatedAt: new Date().toISOString(),
      };
      save();
      return { providerId, configured: true, masked: records[ownerId][providerId].masked, allowedHosts: hosts };
    },
    deleteKey({ ownerId = 'owner:founder', providerId } = {}) {
      if (records[ownerId] && records[ownerId][providerId]) {
        delete records[ownerId][providerId];
        save();
        return true;
      }
      return false;
    },
    getKey({ ownerId = 'owner:founder', providerId, allowEnvFallback = true } = {}) {
      const entry = records[ownerId]?.[providerId];
      if (entry?.envelope) {
        const aad = `agentmine-key:v2:${ownerId}:${providerId}`;
        return decryptSecretValue(entry.envelope, masterKey, aad);
      }
      return allowEnvFallback ? getEnvFallback(providerId) : '';
    },
    assertHostAllowedForProvider({ ownerId = 'owner:founder', providerId, targetUrl } = {}) {
      const def = providerMap.get(providerId);
      const hosts = records[ownerId]?.[providerId]?.allowedHosts || def?.hosts || [];
      if (!isHostAllowed(targetUrl, hosts)) {
        const err = new Error(`Host "${targetUrl}" is not allowed for provider "${providerId}".`);
        err.code = 'HOST_PIN_VIOLATION';
        throw err;
      }
      return true;
    },
    rotateMasterKey(nextMasterKey = crypto.randomBytes(32)) {
      const nextBuf = Buffer.isBuffer(nextMasterKey) ? nextMasterKey : Buffer.from(String(nextMasterKey), 'hex');
      if (nextBuf.length !== 32) throw new Error('New master key must be 32 bytes (256-bit).');
      const reencrypted = {};
      let count = 0;
      for (const [ownerId, byProv] of Object.entries(records)) {
        reencrypted[ownerId] = {};
        for (const [providerId, entry] of Object.entries(byProv || {})) {
          if (!entry?.envelope) continue;
          const aad = `agentmine-key:v2:${ownerId}:${providerId}`;
          const plain = decryptSecretValue(entry.envelope, masterKey, aad);
          reencrypted[ownerId][providerId] = {
            ...entry,
            envelope: encryptSecretValue(plain, nextBuf, aad),
            updatedAt: new Date().toISOString(),
          };
          count += 1;
        }
      }
      masterKey = nextBuf;
      records = reencrypted;
      if (masterKeyPath) {
        const tmp = `${masterKeyPath}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
        fs.writeFileSync(tmp, `${nextBuf.toString('hex')}\n`, { mode: 0o600 });
        fs.renameSync(tmp, masterKeyPath);
      }
      save();
      return { rotated: count };
    },
    getMaskedStatus({ ownerId = 'owner:founder', allowEnvFallback = true } = {}) {
      return providerList.map((def) => {
        const entry = records[ownerId]?.[def.id];
        if (entry?.envelope) {
          return {
            id: def.id,
            label: def.label,
            configured: true,
            source: 'vault',
            masked: entry.masked,
            allowedHosts: entry.allowedHosts || def.hosts || [],
            updatedAt: entry.updatedAt,
          };
        }
        const envVal = allowEnvFallback ? getEnvFallback(def.id) : '';
        return {
          id: def.id,
          label: def.label,
          configured: Boolean(envVal),
          source: envVal ? 'env' : 'none',
          masked: envVal ? maskSecret(envVal) : '',
          allowedHosts: def.hosts || [],
          updatedAt: null,
        };
      });
    },
  };
}
