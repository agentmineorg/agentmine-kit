/**
 * @agentmine/media-kit — Zero-Dependency Layer-1 ($0) Short-Form Video Production Primitives
 *
 * Extracted from shortforge, shortforge-studio-staging (overlay-engine, smart-pace,
 * pipeline-runner, video-qa-gate, scene-checkpoints), agentmine-content-desk (media-service),
 * and mememishistv-piloto.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Formats seconds into exact ASS timestamp `H:MM:SS.cc` using total centiseconds
 * so boundary values like `59.999` cleanly carry over to `0:01:00.00`.
 */
export function formatAssTimestamp(seconds) {
  const s = Number(seconds);
  const totalCs = Number.isFinite(s) && s > 0 ? Math.round(s * 100) : 0;
  const cs = totalCs % 100;
  const totalSec = Math.floor(totalCs / 100);
  const sec = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);
  const pad2 = (n) => String(n).padStart(2, '0');
  return `${h}:${pad2(m)}:${pad2(sec)}.${pad2(cs)}`;
}

/**
 * Strips/escapes ASS override braces `{...}` and newlines so arbitrary text cannot break subtitle rendering.
 */
export function sanitizeAssText(text = '') {
  return String(text ?? '')
    .replace(/[{}]/g, '')
    .replace(/\r?\n/g, '\\N')
    .trim();
}

/**
 * Splits spoken text into mobile-safe kinetic caption chunks timed evenly across durationSec.
 * Safely clamps `wordsPerChunk` (>= 1) to prevent zero-step infinite loops.
 */
export function buildKineticCaptionChunks(
  text = '',
  { durationSec = 10, startSec = 0, wordsPerChunk = 3, speaker = 'Default' } = {}
) {
  const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (words.length === 0) return [];
  const wpc = Math.max(1, Math.min(12, Math.floor(Number(wordsPerChunk) || 3)));
  const safeStart = Math.max(0, Number(startSec) || 0);
  const chunks = [];
  for (let i = 0; i < words.length; i += wpc) {
    chunks.push(words.slice(i, i + wpc).join(' '));
  }
  const safeDur = Math.max(0.5, Number(durationSec) || 10);
  const step = safeDur / chunks.length;
  return chunks.map((chunkText, idx) => ({
    index: idx,
    speaker,
    text: chunkText,
    startSec: Number((safeStart + idx * step).toFixed(2)),
    endSec: Number((safeStart + (idx + 1) * step).toFixed(2)),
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
  const safeColors = speakerColors && Object.keys(speakerColors).length > 0
    ? speakerColors
    : { Default: '&H00FFFFFF' };
  const styles = Object.entries(safeColors).map(
    ([name, primaryColor]) =>
      `Style: ${name},${fontName},${fontSize},${primaryColor},&H000000FF,&H00101010,&H80000000,-1,0,0,0,100,100,0,0,1,4,2,2,72,72,${marginV},1`
  );
  const defaultStyle = safeColors.Default ? 'Default' : Object.keys(safeColors)[0];
  const events = (Array.isArray(chunks) ? chunks : []).map((c) => {
    const style = safeColors[c?.speaker] ? c.speaker : defaultStyle;
    const cleanText = sanitizeAssText(c?.text || '');
    return `Dialogue: 0,${formatAssTimestamp(c?.startSec)},${formatAssTimestamp(c?.endSec)},${style},,0,0,0,,${cleanText}`;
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
      const start = curStart ?? 0;
      if (end >= start) {
        ranges.push({ start, end, duration: Number((end - start).toFixed(3)) });
      }
      curStart = null;
    }
  }
  return ranges;
}

export function planSmartPaceTrim({ durationSec, silenceRanges = [], padSec = 0.08, minKeepSec = 1.2 } = {}) {
  const total = Math.max(0, Number(durationSec) || 0);
  const safePad = Math.max(0, Number(padSec) || 0);
  const safeMin = Math.max(0.1, Number(minKeepSec) || 1.2);
  if (total <= safeMin || !Array.isArray(silenceRanges) || silenceRanges.length === 0) {
    return { startSec: 0, endSec: total, trimmedSec: 0 };
  }
  let startSec = 0;
  let endSec = total;

  const leading = silenceRanges.find((r) => Number(r.start) <= 0.05 && Number(r.end) < total - safeMin);
  if (leading && leading.end > safePad) {
    startSec = Math.max(0, Number((leading.end - safePad).toFixed(3)));
  }

  const trailing = [...silenceRanges].reverse().find((r) => Number(r.end) >= total - 0.1 && Number(r.start) > startSec + safeMin);
  if (trailing && trailing.start + safePad < total) {
    endSec = Math.min(total, Number((trailing.start + safePad).toFixed(3)));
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
 * Clamps `targetDurationSec` (<= 3600s) and supports optional `maxClips`.
 */
export function solveCheapestClipDurations({ targetDurationSec = 24, clipOptions = [], maxClips = 60 } = {}) {
  const target = Math.max(1, Math.min(3600, Math.ceil(Number(targetDurationSec) || 1)));
  const clipCap = Math.max(1, Math.min(200, Math.floor(Number(maxClips) || 60)));
  const opts = (Array.isArray(clipOptions) ? clipOptions : [])
    .map((o) => ({
      durationSec: Math.round(Number(o?.durationSec)),
      costUsd: Number(o?.costUsd),
      label: o?.label || `${o?.durationSec}s`,
    }))
    .filter((o) => Number.isFinite(o.durationSec) && o.durationSec > 0 && Number.isFinite(o.costUsd) && o.costUsd >= 0);
  if (opts.length === 0) return { totalDurationSec: 0, totalCostUsd: 0, clips: [] };

  const maxStep = Math.max(...opts.map((o) => o.durationSec));
  const limit = target + maxStep;
  const dp = Array(limit + 1).fill(Infinity);
  const clipCount = Array(limit + 1).fill(Infinity);
  const parent = Array(limit + 1).fill(null);
  dp[0] = 0;
  clipCount[0] = 0;

  for (let d = 0; d < target; d += 1) {
    if (!Number.isFinite(dp[d]) || clipCount[d] >= clipCap) continue;
    for (const opt of opts) {
      const next = d + opt.durationSec;
      if (next > limit) continue;
      const candCost = dp[d] + opt.costUsd;
      const candClips = clipCount[d] + 1;
      if (candCost < dp[next] - 1e-9 || (Math.abs(candCost - dp[next]) <= 1e-9 && candClips < clipCount[next])) {
        dp[next] = candCost;
        clipCount[next] = candClips;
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
 * Supports 9:16, 16:9, and 1:1 aspect checks, min/max duration, resolution, FPS, and spoken audio check.
 */
export function evaluateMediaProbe(
  probe = {},
  {
    requireAudio = true,
    expectedAspect = '9:16',
    minDurationSec = 4,
    maxDurationSec = null,
    minHeight = 0,
    minFps = 0,
  } = {}
) {
  const issues = [];
  const durationSec = Number(probe?.durationSec || 0);
  const width = Number(probe?.width || 0);
  const height = Number(probe?.height || 0);
  const fps = Number(probe?.fps || 0);
  const hasAudio = Boolean(probe?.hasAudio);
  const hasSpeech = probe?.hasSpeech !== undefined ? Boolean(probe.hasSpeech) : hasAudio;

  if (durationSec < minDurationSec) {
    issues.push({ code: 'TOO_SHORT', detail: `Duration ${durationSec}s is under minimum ${minDurationSec}s.` });
  }
  if (maxDurationSec && durationSec > maxDurationSec) {
    issues.push({ code: 'TOO_LONG', detail: `Duration ${durationSec}s exceeds maximum ${maxDurationSec}s.` });
  }
  if (requireAudio && (!hasAudio || !hasSpeech)) {
    issues.push({ code: 'SILENT_BROLL_ONLY', detail: 'Video lacks spoken audio track (B-roll only).' });
  }
  if (width > 0 && height > 0) {
    if (expectedAspect === '9:16' && height <= width) {
      issues.push({ code: 'WRONG_ASPECT_RATIO', detail: `Expected 9:16 vertical video, got ${width}x${height}.` });
    } else if (expectedAspect === '16:9' && width <= height) {
      issues.push({ code: 'WRONG_ASPECT_RATIO', detail: `Expected 16:9 landscape video, got ${width}x${height}.` });
    } else if (expectedAspect === '1:1' && Math.abs(width - height) / Math.max(width, height) > 0.08) {
      issues.push({ code: 'WRONG_ASPECT_RATIO', detail: `Expected 1:1 square video, got ${width}x${height}.` });
    }
  }
  if (minHeight > 0 && height > 0 && height < minHeight) {
    issues.push({ code: 'LOW_RESOLUTION', detail: `Video height ${height}px is below minimum ${minHeight}px.` });
  }
  if (minFps > 0 && fps > 0 && fps < minFps) {
    issues.push({ code: 'LOW_FPS', detail: `Video frame rate ${fps}fps is below minimum ${minFps}fps.` });
  }

  return {
    ok: issues.length === 0,
    layer: 'L1',
    costUsd: 0,
    issues,
  };
}

/**
 * Atomic crash-resumable scene checkpoint store for multi-clip video pipelines.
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
        const tmp = `${fp}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
        fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2));
        fs.renameSync(tmp, fp);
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
    listCompletedScenes(jobId) {
      const manifest = this.load(jobId);
      return Object.keys(manifest.scenes || {}).sort((a, b) => Number(a) - Number(b));
    },
    clear(jobId) {
      mem.delete(jobId);
      const fp = fileFor(jobId);
      if (fp && fs.existsSync(fp)) {
        try {
          fs.unlinkSync(fp);
        } catch {}
      }
      return true;
    },
  };
}
