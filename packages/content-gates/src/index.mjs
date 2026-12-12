/**
 * @agentmine/content-gates — Deterministic Layer-1 ($0) Content Quality,
 * Anti-Slop, Emotion Vector, Anti-Impersonation & Creator Taste Scoring Engine.
 *
 * Extracted from agentmine-content-desk (src/ai-engine.mjs, src/db.mjs)
 * and shortforge-studio-staging (src/services/creator-clone.mjs).
 */

export const EMOTION_KEYS = Object.freeze(['curiosity', 'satire', 'outrage', 'empathy', 'urgency', 'awe']);

export const DEFAULT_SLOP_PHRASES = Object.freeze([
  'revolutionary',
  'game-changer',
  'game changer',
  'unlock the future',
  "in today's fast-paced",
  'delve into',
  'digital tapestry',
  'paradigm shift',
  'seamlessly elevate',
  'supercharge your',
  'unleash the power',
  'testament to',
  'ever-evolving',
  'cutting-edge',
  'navigating the landscape',
  'beacon of',
  'in conclusion',
]);

const EMOTION_LEXICON = {
  curiosity: /\b(why|how|secret|weird|nobody talks about|actually|turns out|data|studied|experiment|tested|surprising|counterintuitive|hidden|real reason)\b/gi,
  satire: /\b(lol|lmao|hilarious|ironic|absurd|meanwhile|literally|clown|circus|parody|satire|joke|funny|laugh|pretending|corporate|buzzword|delusional)\b/gi,
  outrage: /\b(broken|stupid|ridiculous|scam|infuriating|hate|sick of|terrible|horrible|garbage|waste|lie|corrupt|furious|nonsense|stop doing|embarrassing|rage)\b/gi,
  empathy: /\b(honest|admit|struggled|burnout|tired|felt|human|friend|family|real talk|vulnerable|afraid|mistake|learned the hard way|lonely|grateful)\b/gi,
  urgency: /\b(now|today|before it's too late|warning|shift|deadline|risk|collapse|losing|fast|alert|dont miss|don't ignore|next 6 months|immediately)\b/gi,
  awe: /\b(insane|mind-blowing|built|shipped|demo|10x|zero to|breakthrough|live|watch this|incredible|wild|amazing|first time|works in real time)\b/gi,
};

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function normalizeEmotionVector(input = {}) {
  const clean = {};
  let sum = 0;
  for (const key of EMOTION_KEYS) {
    const val = Math.max(0, Math.min(100, Number(input?.[key] || 0)));
    clean[key] = Number.isFinite(val) ? Math.round(val) : 0;
    sum += clean[key];
  }
  if (sum <= 0) return { curiosity: 40, satire: 20, outrage: 15, empathy: 15, urgency: 5, awe: 5 };
  const normalized = {};
  let running = 0;
  EMOTION_KEYS.forEach((key, idx) => {
    if (idx === EMOTION_KEYS.length - 1) {
      normalized[key] = Math.max(0, 100 - running);
    } else {
      const scaled = Math.round((clean[key] / sum) * 100);
      normalized[key] = scaled;
      running += scaled;
    }
  });
  return normalized;
}

export function getDominantEmotion(vec = {}) {
  let bestKey = 'curiosity';
  let bestVal = -1;
  for (const key of EMOTION_KEYS) {
    const v = Number(vec?.[key] || 0);
    if (v > bestVal) {
      bestVal = v;
      bestKey = key;
    }
  }
  return bestKey;
}

export function classifyEmotionVector(text = '') {
  const clean = String(text || '');
  const scores = {};
  let hits = 0;
  for (const key of EMOTION_KEYS) {
    const matches = clean.match(EMOTION_LEXICON[key]);
    const count = matches ? matches.length : 0;
    scores[key] = count * 22 + (key === 'curiosity' ? 12 : 4);
    hits += count;
  }
  if (/[!?]{2,}/.test(clean)) {
    scores.outrage += 12;
    scores.urgency += 10;
  }
  if (/\?/.test(clean)) scores.curiosity += 14;
  if (hits === 0) return { curiosity: 40, empathy: 20, satire: 15, awe: 10, urgency: 10, outrage: 5 };
  return normalizeEmotionVector(scores);
}

/**
 * Word-boundary-aware, deduplicated Layer-1 AI-slop buzzword detector.
 */
export function detectAiSlop(text = '', extraPhrases = []) {
  const hay = String(text || '');
  if (!hay.trim()) return [];
  const list = [...new Set([...DEFAULT_SLOP_PHRASES, ...(Array.isArray(extraPhrases) ? extraPhrases : [])].map((p) => String(p || '').trim()).filter(Boolean))];
  const hits = [];
  for (const phrase of list) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(phrase)}(?![\\p{L}\\p{N}])`, 'iu');
    if (re.test(hay)) hits.push(phrase);
  }
  return hits;
}

export function extractSpokenScript(body = '') {
  return String(body || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .filter((l) => !/^\[.*\]$/.test(l))
    .filter((l) => !/^(?:caption|visual|b-roll|sfx|music|camera)\s*:/i.test(l))
    .map((l) => l.replace(/^\[[^\]]+\]\s*/, '').replace(/^["']|["']$/g, '').trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Unicode-aware detector for verbatim copying (>= minVerbatimWords consecutive words)
 * or first-person impersonation of a third-party source post.
 */
export function detectSourceMisuse({ draftText = '', sourceText = '', minVerbatimWords = 7 } = {}) {
  const minW = Math.max(3, Math.floor(Number(minVerbatimWords) || 7));
  const norm = (s) =>
    String(s || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s']/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const dWords = norm(draftText).split(' ').filter(Boolean);
  const sWords = norm(sourceText).split(' ').filter(Boolean);

  let verbatimMatch = null;
  if (dWords.length >= minW && sWords.length >= minW) {
    const sourceNgrams = new Set();
    for (let i = 0; i <= sWords.length - minW; i += 1) {
      sourceNgrams.add(sWords.slice(i, i + minW).join(' '));
    }
    for (let i = 0; i <= dWords.length - minW; i += 1) {
      const gram = dWords.slice(i, i + minW).join(' ');
      if (sourceNgrams.has(gram)) {
        verbatimMatch = gram;
        break;
      }
    }
  }

  const firstPersonEventRe =
    /\b(i bought|i sold|i hired|i fired|i quit|i built|i lost|i spent|my startup|my company|my client|my boss told me|yesterday i)\b/i;
  const sourceHasFirstPerson = firstPersonEventRe.test(String(sourceText || ''));
  const draftHasFirstPerson = firstPersonEventRe.test(String(draftText || ''));
  const hasAttribution = /\b(saw a post|someone shared|a founder|according to|this thread|via|credit|@)\b/i.test(String(draftText || ''));
  const impersonationRisk = sourceHasFirstPerson && draftHasFirstPerson && !hasAttribution;

  return {
    misuse: Boolean(verbatimMatch || impersonationRisk),
    verbatimMatch,
    impersonationRisk,
  };
}

/**
 * Deterministic Layer-1 ($0) quality evaluator for social posts and short-form video scripts.
 */
export function evaluateDraftQuality({
  kind = 'x_post',
  title = '',
  hook = '',
  body = '',
  sourceText = '',
  mediaKind = '',
  hasSpeech = null,
  extraSlopPhrases = [],
} = {}) {
  const flags = [];
  const strengths = [];
  let score = 78;

  const fullText = `${title}\n${hook}\n${body}`;
  const bodyTrim = String(body || '').trim();
  const firstLine = bodyTrim.split(/\r?\n/).find((l) => l.trim() && !/^\[.*\]$/.test(l.trim())) || hook || '';

  const slopHits = detectAiSlop(fullText, extraSlopPhrases);
  if (slopHits.length > 0) {
    score -= slopHits.length * 14;
    flags.push(`Generic AI buzzwords detected: ${slopHits.join(', ')}`);
  } else {
    strengths.push('Zero generic AI buzzwords');
  }

  if (firstLine.length < 15) {
    score -= 12;
    flags.push('Opening hook is too short.');
  } else if (firstLine.length <= 140) {
    score += 6;
    strengths.push('Tight opening hook');
  } else {
    score -= 6;
    flags.push('Opening hook exceeds 140 chars.');
  }

  // Hashtag spam & ALL-CAPS shouting checks
  const hashtags = bodyTrim.match(/#[a-z0-9_]+/gi) || [];
  if (hashtags.length > 4) {
    score -= 10;
    flags.push(`Excessive hashtag spam (${hashtags.length} hashtags; keep <= 4).`);
  }
  const letters = bodyTrim.replace(/[^a-zA-Z]/g, '');
  const upperLetters = bodyTrim.replace(/[^A-Z]/g, '');
  if (letters.length >= 40 && upperLetters.length / letters.length > 0.55) {
    score -= 12;
    flags.push('Excessive ALL-CAPS shouting.');
  }

  if (sourceText) {
    const misuse = detectSourceMisuse({ draftText: bodyTrim, sourceText });
    if (misuse.misuse) {
      score -= 30;
      flags.push(misuse.verbatimMatch ? `Verbatim copy detected: "${misuse.verbatimMatch}"` : 'First-person impersonation of third-party story without attribution.');
    }
  }

  const emotions = classifyEmotionVector(`${hook} ${body}`);
  const dominantEmotion = getDominantEmotion(emotions);
  if (emotions[dominantEmotion] >= 28) {
    score += 5;
    strengths.push(`Clear emotional anchor (${dominantEmotion} ${emotions[dominantEmotion]}%)`);
  }

  let spokenWordCount = 0;
  let estimatedSpeechSec = 0;
  if (kind === 'youtube_short') {
    const spoken = extractSpokenScript(bodyTrim);
    spokenWordCount = spoken.split(/\s+/).filter(Boolean).length;
    estimatedSpeechSec = Math.round(spokenWordCount / 2.6);
    if (spokenWordCount < 35) {
      score -= 18;
      flags.push(`Spoken script is only ${spokenWordCount} words (needs 45-110 words).`);
    } else if (spokenWordCount <= 135) {
      score += 6;
      strengths.push(`Speakable Short pacing (~${estimatedSpeechSec}s)`);
    } else {
      score -= 8;
      flags.push(`Spoken script is ${spokenWordCount} words (~${estimatedSpeechSec}s; may exceed 60s Short pacing).`);
    }
    if (mediaKind === 'broll_only' || hasSpeech === false) {
      score -= 28;
      flags.push('Silent B-roll only — narration required.');
    }
  } else if (bodyTrim.length < 40) {
    score -= 15;
    flags.push('Post is too short to deliver an angle.');
  }

  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  return {
    ok: clamped >= 65 && flags.length === 0,
    score: clamped,
    dominantEmotion,
    emotions,
    slopHits,
    spokenWordCount,
    estimatedSpeechSec,
    flags,
    strengths,
    layer: 'L1',
    costUsd: 0,
  };
}

/**
 * Scores a draft against a creator's target emotion weights & preferred/avoided keywords ($0).
 */
export function scoreWithTasteProfile(text, { targetEmotions = {}, preferredTerms = [], avoidedTerms = [] } = {}) {
  const vec = classifyEmotionVector(text);
  const target = normalizeEmotionVector(targetEmotions);
  let l1Dist = 0;
  for (const k of EMOTION_KEYS) l1Dist += Math.abs((vec[k] || 0) - (target[k] || 0));
  let alignment = Math.max(0, 100 - Math.round(l1Dist * 0.5));

  const lower = String(text || '').toLowerCase();
  const preferredHits = [...new Set((preferredTerms || []).filter((t) => t && lower.includes(String(t).toLowerCase())))];
  const avoidedHits = [...new Set((avoidedTerms || []).filter((t) => t && lower.includes(String(t).toLowerCase())))];
  alignment = Math.max(0, Math.min(100, alignment + preferredHits.length * 6 - avoidedHits.length * 15));

  return { score: alignment, emotions: vec, preferredHits, avoidedHits };
}
