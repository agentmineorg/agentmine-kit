/**
 * @agentmine/workflow-dag — Zero-Dependency Layer-1 ($0) Resilient DAG Pipeline Runner
 * & Process-Wide FIFO Resource Mutex.
 *
 * Extracted from agentmine-flow-studio (ProductionRunner), shortforge-studio-staging
 * (pipeline-runner, withGoogleFlowBrowserLock, scene-checkpoints), and browser-bridge.
 */

import fs from 'node:fs';
import path from 'node:path';

/**
 * Strict FIFO resource mutex (e.g., prevents concurrent browser tab collisions or GPU contention).
 */
export function createResourceMutex() {
  const tails = new Map();

  return {
    async withLock(resourceKey, fn) {
      const key = String(resourceKey || 'default');
      const prev = tails.get(key) || Promise.resolve();
      let release;
      const current = new Promise((resolve) => {
        release = resolve;
      });
      const chain = prev.then(() => current);
      tails.set(key, chain);

      await prev;
      try {
        return await fn();
      } finally {
        release();
        if (tails.get(key) === chain) tails.delete(key);
      }
    },
  };
}

/**
 * Validates a DAG definition (checks duplicate IDs, missing dependencies, and cycles).
 */
export function validateDagSteps(steps = []) {
  const errors = [];
  if (!Array.isArray(steps) || steps.length === 0) {
    return { valid: false, errors: ['DAG requires a non-empty steps array.'] };
  }
  const byId = new Map();
  for (const s of steps) {
    if (!s?.id || typeof s.id !== 'string') {
      errors.push('Every step requires a string id.');
      continue;
    }
    if (byId.has(s.id)) errors.push(`Duplicate step id "${s.id}".`);
    byId.set(s.id, s);
  }
  for (const s of steps) {
    for (const dep of s.dependsOn || []) {
      if (!byId.has(dep)) errors.push(`Step "${s.id}" depends on unknown step "${dep}".`);
    }
  }
  if (errors.length > 0) return { valid: false, errors };

  // Kahn's topological cycle check
  const inDegree = new Map();
  const adj = new Map();
  for (const s of steps) {
    inDegree.set(s.id, (s.dependsOn || []).length);
    adj.set(s.id, []);
  }
  for (const s of steps) {
    for (const dep of s.dependsOn || []) adj.get(dep).push(s.id);
  }
  const q = [...inDegree.entries()].filter(([, d]) => d === 0).map(([id]) => id);
  let visited = 0;
  while (q.length > 0) {
    const id = q.shift();
    visited += 1;
    for (const nxt of adj.get(id)) {
      const nextDeg = inDegree.get(nxt) - 1;
      inDegree.set(nxt, nextDeg);
      if (nextDeg === 0) q.push(nxt);
    }
  }
  if (visited !== steps.length) {
    errors.push('Cycle detected in DAG dependencies.');
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Executes a DAG of steps with:
 *  - Parallel execution of independent ready steps (bounded by `concurrency`)
 *  - Crash-resumable JSON checkpointing (`checkpointFile`) — skips already-completed steps on restart!
 *  - Per-step retry with backoff (`retries`, `retryDelayMs`)
 *  - Live `onProgress` telemetry hook (ready for SSE streaming)
 *  - Clean `AbortSignal` cancellation
 */
export async function runDagWorkflow({
  runId = `run_${Date.now().toString(36)}`,
  steps = [],
  context = {},
  concurrency = 4,
  checkpointFile = null,
  signal = null,
  onProgress = null,
} = {}) {
  const check = validateDagSteps(steps);
  if (!check.valid) throw new Error(`Invalid DAG: ${check.errors.join(' ')}`);

  const outputs = {};
  const stepStates = {};

  if (checkpointFile && fs.existsSync(checkpointFile)) {
    try {
      const saved = JSON.parse(fs.readFileSync(checkpointFile, 'utf8'));
      if (saved && saved.runId === runId && saved.outputs) {
        Object.assign(outputs, saved.outputs);
        Object.assign(stepStates, saved.stepStates || {});
      }
    } catch {}
  }

  function saveCheckpoint() {
    if (!checkpointFile) return;
    fs.mkdirSync(path.dirname(checkpointFile), { recursive: true });
    const tmp = `${checkpointFile}.tmp.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify({ runId, outputs, stepStates, updatedAt: new Date().toISOString() }, null, 2));
    fs.renameSync(tmp, checkpointFile);
  }

  function emit(evt) {
    if (typeof onProgress === 'function') {
      try {
        onProgress({ runId, timestamp: new Date().toISOString(), ...evt });
      } catch {}
    }
  }

  const completed = new Set(Object.entries(stepStates).filter(([, st]) => st.status === 'done').map(([id]) => id));
  const pending = new Set(steps.map((s) => s.id).filter((id) => !completed.has(id)));
  const running = new Set();
  const byId = new Map(steps.map((s) => [s.id, s]));

  const startedAt = performance.now();
  let fatalError = null;

  async function executeStep(step) {
    const maxAttempts = Math.max(1, Number(step.retries || 0) + 1);
    const delayMs = Math.max(0, Number(step.retryDelayMs ?? 15));
    const t0 = performance.now();

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      if (signal?.aborted) {
        const err = new Error('Workflow aborted.');
        err.code = 'ABORTED';
        throw err;
      }
      emit({ type: 'step_started', stepId: step.id, attempt });
      try {
        const result = await step.run({ context, outputs: { ...outputs }, signal, attempt });
        outputs[step.id] = result;
        stepStates[step.id] = {
          status: 'done',
          attempts: attempt,
          durationMs: Number((performance.now() - t0).toFixed(2)),
        };
        completed.add(step.id);
        saveCheckpoint();
        emit({ type: 'step_completed', stepId: step.id, durationMs: stepStates[step.id].durationMs });
        return;
      } catch (err) {
        if (attempt >= maxAttempts || signal?.aborted) {
          stepStates[step.id] = { status: 'failed', attempts: attempt, error: err?.message || String(err) };
          saveCheckpoint();
          emit({ type: 'step_failed', stepId: step.id, error: err?.message || String(err) });
          throw err;
        }
        if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs * attempt));
      }
    }
  }

  while ((pending.size > 0 || running.size > 0) && !fatalError) {
    const ready = [...pending]
      .map((id) => byId.get(id))
      .filter((s) => (s.dependsOn || []).every((dep) => completed.has(dep)));

    if (ready.length === 0 && running.size === 0) break;

    const batch = ready.slice(0, Math.max(1, concurrency - running.size));
    const promises = batch.map((step) => {
      pending.delete(step.id);
      running.add(step.id);
      return executeStep(step)
        .catch((err) => {
          if (!fatalError) fatalError = err;
        })
        .finally(() => {
          running.delete(step.id);
        });
    });

    await Promise.race(promises.length > 0 ? promises : [Promise.resolve()]);
    if (running.size > 0 && pending.size === 0) {
      await Promise.all(promises);
    }
  }

  if (fatalError) throw fatalError;

  return {
    ok: true,
    runId,
    durationMs: Number((performance.now() - startedAt).toFixed(2)),
    outputs,
    stepStates,
  };
}
