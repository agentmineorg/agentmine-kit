/**
 * @agentmine/media-kit — Zero-Dependency Layer-1 ($0) Short-Form Video Production Primitives
 *
 * Extracted from shortforge, shortforge-studio-staging (overlay-engine, smart-pace,
 * pipeline-runner, video-qa-gate, scene-checkpoints), agentmine-content-desk (media-service),
 * and mememishistv-piloto.
 */

import fs from 'node:fs';
import path from 'node:path';

export function formatAssTimestamp(seconds) {
  const s = Math.max(0, Number(seconds) || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  const cs = Math.round((s - Math.floor(s)) * 100);
  const pad2 = (n) => String(n).padStart(2, '0');
  return `${h}:${pad2(m)}:${pad2(sec)}.${pad2(Math.min(99, cs))}`;
}

/**
 * Splits spoken text into mobile-safe 2-4 word kinetic caption chunks timed evenly across durationSec.
 */
export function buildKineticCaptionChunks(text = '', { durationSec = 10, startSec = 0, wordsPerChunk = 3, speaker = 'Default' } = {}) {
  const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (words.length === 0) return [];
  const chunks = [];
  for (let i = 0; i < words.length; i += wordsPerChunk) {
    chunks.push(words.slice(i, i + wordsPerChunk).join(' '));
  }
  const safeDur = Math.max(0.5, Number(durationSec) || 10);
  const step = safeDur / chunks.length;
  return chunks.map((chunkText, idx) => ({
    index: idx,
    speaker,
    text: chunkText,
    startSec: Number((startSec + idx * step).toFixed(2)),
    endSec: Number((startSec + (idx + 1) * step).toFixed(2)),
  }));
}

/**
 * Generates a 9:16 mobile-safe ASS subtitle document with crisp outline & bottom safe-zone margin.
 */
export function buildAssDocument(chunks = [], {
  playResX = 1080,
  playResY = 1920,
  fontName = 'Arial',
  fontSize = 68,
  marginV = 340,
  speakerColors = { Default: '&H00FFFFFF', Punch: '&H0000D7FF' },
} = {}) {
  const styles = Object.entries(speakerColors).map(
    ([name, primaryColor]) =>
      `Style: ${name},${fontName},${fontSize},${primaryColor},&H000000FF,&H00101010,&H80000000,-1,0,0,0,100,100,0,0,1,4,2,2,72,72,${marginV},1`
  );
  const events = chunks.map((c) => {
    const style = speakerColors[c.speaker] ? c.speaker : 'Default';
    const cleanText = String(c.text || '').replace(/\r?\n/g, '\\N');
    return `Dialogue: 0,${formatAssTimestamp(c.startSec)},${formatAssTimestamp(c.endSec)},${style},,0,0,0,,${cleanText}`;
  });
  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${playResX}`,
    `PlayResY: ${playResY}`,
    'WrapStyle: 2',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    ...styles,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events,
    '',
  ].join('\n');
}

/**
 * Parses FFmpeg `silencedetect` stderr log and plans smart dead-air head/tail trims
 * while preserving natural breathing room (padSec) and minimum clip duration.
 */
export function parseSilenceDetectLog(stderr = '') {
  const ranges = [];
  let curStart = null;
  for (const line of String(stderr || '').split(/\r?\n/)) {
    const sm = /silence_start:\s*([0-9.]+)/.exec(line);
    if (sm) curStart = Number(sm[1]);
    const em = /silence_end:\s*([0-9.]+)/.exec(line);
    if (em) {
      const end = Number(em[1]);
      ranges.push({ start: curStart ?? 0, end, duration: Number((end - (curStart ?? 0)).toFixed(3)) });
      curStart = null;
    }
  }
  return ranges;
}

export function planSmartPaceTrim({ durationSec, silenceRanges = [], padSec = 0.08, minKeepSec = 1.2 } = {}) {
  const total = Math.max(0, Number(durationSec) || 0);
  if (total <= minKeepSec || !Array.isArray(silenceRanges) || silenceRanges.length === 0) {
    return { startSec: 0, endSec: total, trimmedSec: 0 };
  }
  let startSec = 0;
  let endSec = total;

  const leading = silenceRanges.find((r) => r.start <= 0.05 && r.end < total - minKeepSec);
  if (leading && leading.end > padSec) {
    startSec = Math.max(0, Number((leading.end - padSec).toFixed(3)));
  }

  const trailing = [...silenceRanges].reverse().find((r) => r.end >= total - 0.1 && r.start > startSec + minKeepSec);
  if (trailing && trailing.start + padSec < total) {
    endSec = Math.min(total, Number((trailing.start + padSec).toFixed(3)));
  }

  return {
    startSec,
    endSec,
    trimmedSec: Number(Math.max(0, total - (endSec - startSec)).toFixed(3)),
  };
}

/**
 * Dynamic Programming Cheapest-Clip Duration Solver (extracted from shortforge-studio-staging).
 * Given a target video duration and available clip options `[{ durationSec, costUsd }]`,
 * finds the exact combination meeting `>= targetDurationSec` at minimum total USD cost.
 */
export function solveCheapestClipDurations({ targetDurationSec = 24, clipOptions = [] } = {}) {
  const target = Math.max(1, Math.ceil(Number(targetDurationSec) || 1));
  const opts = (clipOptions || [])
    .map((o) => ({ durationSec: Math.max(1, Math.round(Number(o.durationSec))), costUsd: Math.max(0, Number(o.costUsd || 0)), label: o.label || `${o.durationSec}s` }))
    .filter((o) => o.durationSec > 0);
  if (opts.length === 0) return { totalDurationSec: 0, totalCostUsd: 0, clips: [] };

  const maxStep = Math.max(...opts.map((o) => o.durationSec));
  const limit = target + maxStep;
  const dp = Array(limit + 1).fill(Infinity);
  const parent = Array(limit + 1).fill(null);
  dp[0] = 0;

  for (let d = 0; d < target; d += 1) {
    if (!Number.isFinite(dp[d])) continue;
    for (const opt of opts) {
      const next = d + opt.durationSec;
      if (next > limit) continue;
      const candCost = dp[d] + opt.costUsd;
      if (candCost < dp[next] - 1e-9) {
        dp[next] = candCost;
        parent[next] = { prev: d, opt };
      }
    }
  }

  let bestDur = -1;
  let bestCost = Infinity;
  for (let d = target; d <= limit; d += 1) {
    if (dp[d] < bestCost - 1e-9) {
      bestCost = dp[d];
      bestDur = d;
    }
  }
  if (bestDur < 0) return { totalDurationSec: 0, totalCostUsd: 0, clips: [] };

  const clips = [];
  let cur = bestDur;
  while (cur > 0 && parent[cur]) {
    clips.unshift(parent[cur].opt);
    cur = parent[cur].prev;
  }
  return {
    totalDurationSec: bestDur,
    totalCostUsd: Number(bestCost.toFixed(4)),
    clips,
  };
}

/**
 * Deterministic Layer-1 ($0) FFprobe Media QA Gate.
 * Catches silent B-roll-only clips, wrong aspect ratio, or duration drift before human review.
 */
export function evaluateMediaProbe(probe = {}, { requireAudio = true, expectedAspect = '9:16', minDurationSec = 4 } = {}) {
  const issues = [];
  const durationSec = Number(probe.durationSec || 0);
  const width = Number(probe.width || 0);
  const height = Number(probe.height || 0);
  const hasAudio = Boolean(probe.hasAudio);
  const hasSpeech = probe.hasSpeech !== undefined ? Boolean(probe.hasSpeech) : hasAudio;

  if (durationSec < minDurationSec) {
    issues.push({ code: 'TOO_SHORT', detail: `Duration ${durationSec}s is under minimum ${minDurationSec}s.` });
  }
  if (requireAudio && (!hasAudio || !hasSpeech)) {
    issues.push({ code: 'SILENT_BROLL_ONLY', detail: 'Video lacks spoken audio track (B-roll only).' });
  }
  if (expectedAspect === '9:16' && width > 0 && height > 0 && height <= width) {
    issues.push({ code: 'WRONG_ASPECT_RATIO', detail: `Expected 9:16 vertical video, got ${width}x${height}.` });
  }

  return {
    ok: issues.length === 0,
    layer: 'L1',
    costUsd: 0,
    issues,
  };
}

/**
 * Crash-resumable scene checkpoint store for multi-clip video pipelines.
 */
export function createSceneCheckpointStore({ dirPath = null } = {}) {
  const mem = new Map();

  function fileFor(jobId) {
    const safe = String(jobId || 'job').replace(/[^a-zA-Z0-9_-]/g, '_');
    return dirPath ? path.join(dirPath, `${safe}.checkpoint.json`) : null;
  }

  return {
    save(jobId, sceneIndex, payload) {
      const manifest = this.load(jobId);
      manifest.scenes[String(sceneIndex)] = { ...payload, savedAt: new Date().toISOString() };
      manifest.updatedAt = new Date().toISOString();
      mem.set(jobId, manifest);
      const fp = fileFor(jobId);
      if (fp) {
        fs.mkdirSync(path.dirname(fp), { recursive: true });
        fs.writeFileSync(fp, JSON.stringify(manifest, null, 2));
      }
      return manifest;
    },
    load(jobId) {
      if (mem.has(jobId)) return mem.get(jobId);
      const fp = fileFor(jobId);
      if (fp && fs.existsSync(fp)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(fp, 'utf8'));
          mem.set(jobId, parsed);
          return parsed;
        } catch {}
      }
      return { jobId, scenes: {}, updatedAt: null };
    },
  };
}
