/**
 * @agentmine/workflow-dag — Zero-Dependency Layer-1 ($0) Resilient DAG Pipeline Runner
 * & Process-Wide FIFO Resource Mutex.
 *
 * Extracted from agentmine-flow-studio (ProductionRunner), shortforge-studio-staging
 * (pipeline-runner, withGoogleFlowBrowserLock, scene-checkpoints), and browser-bridge.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Strict FIFO resource mutex (e.g., prevents concurrent browser tab collisions or GPU contention).
 * Supports optional `timeoutMs` and `signal` cancellation while waiting for the lock.
 */
export function createResourceMutex() {
  const tails = new Map();
  const activeCounts = new Map();

  return {
    async withLock(resourceKey, fn, { timeoutMs = 0, signal = null } = {}) {
      if (typeof fn !== 'function') throw new TypeError('withLock requires a callback function.');
      if (signal?.aborted) {
        const err = new Error('Lock acquisition aborted.');
        err.code = 'ABORTED';
        throw err;
      }

      const key = String(resourceKey || 'default');
      const prev = tails.get(key) || Promise.resolve();
      let release;
      const current = new Promise((resolve) => {
        release = resolve;
      });
      const chain = prev.then(() => current);
      tails.set(key, chain);
      activeCounts.set(key, (activeCounts.get(key) || 0) + 1);

      let acquired = false;
      try {
        if (timeoutMs > 0 || signal) {
          await new Promise((resolve, reject) => {
            let settled = false;
            let timer = null;
            const onAbort = () => {
              if (settled) return;
              settled = true;
              if (timer) clearTimeout(timer);
              const err = new Error('Lock acquisition aborted.');
              err.code = 'ABORTED';
              reject(err);
            };
            if (signal) signal.addEventListener('abort', onAbort, { once: true });
            if (timeoutMs > 0) {
              timer = setTimeout(() => {
                if (settled) return;
                settled = true;
                if (signal) signal.removeEventListener('abort', onAbort);
                const err = new Error(`Timed out waiting for lock "${key}" after ${timeoutMs}ms.`);
                err.code = 'LOCK_TIMEOUT';
                reject(err);
              }, timeoutMs);
            }
            prev.then(() => {
              if (settled) return;
              settled = true;
              if (timer) clearTimeout(timer);
              if (signal) signal.removeEventListener('abort', onAbort);
              resolve();
            });
          });
        } else {
          await prev;
        }
        acquired = true;
        return await fn();
      } finally {
        if (!acquired) {
          // Ensure our slot still releases once `prev` resolves so waiters behind us don't deadlock.
          prev.finally(() => {
            release();
            const left = (activeCounts.get(key) || 1) - 1;
            if (left <= 0) activeCounts.delete(key);
            else activeCounts.set(key, left);
            if (tails.get(key) === chain) tails.delete(key);
          });
        } else {
          release();
          const left = (activeCounts.get(key) || 1) - 1;
          if (left <= 0) activeCounts.delete(key);
          else activeCounts.set(key, left);
          if (tails.get(key) === chain) tails.delete(key);
        }
      }
    },
    pendingCount(resourceKey = 'default') {
      return activeCounts.get(String(resourceKey || 'default')) || 0;
    },
  };
}

/**
 * Validates a DAG definition (checks duplicate IDs, run callbacks, missing dependencies,
 * self-dependencies, and cycles) and returns a deterministic topological execution order.
 */
export function validateDagSteps(steps = []) {
  const errors = [];
  if (!Array.isArray(steps) || steps.length === 0) {
    return { valid: false, errors: ['DAG requires a non-empty steps array.'], order: [] };
  }
  const byId = new Map();
  for (const s of steps) {
    if (!s || typeof s !== 'object' || !s.id || typeof s.id !== 'string' || !s.id.trim()) {
      errors.push('Every step requires a non-empty string id.');
      continue;
    }
    if (byId.has(s.id)) errors.push(`Duplicate step id "${s.id}".`);
    if (typeof s.run !== 'function') errors.push(`Step "${s.id}" requires a run function.`);
    byId.set(s.id, s);
  }
  for (const s of steps) {
    if (!s?.id || typeof s.id !== 'string') continue;
    const seenDeps = new Set();
    for (const dep of s.dependsOn || []) {
      if (dep === s.id) errors.push(`Step "${s.id}" cannot depend on itself.`);
      else if (!byId.has(dep)) errors.push(`Step "${s.id}" depends on unknown step "${dep}".`);
      if (seenDeps.has(dep)) errors.push(`Step "${s.id}" lists duplicate dependency "${dep}".`);
      seenDeps.add(dep);
    }
  }
  if (errors.length > 0) return { valid: false, errors, order: [] };

  // Kahn's topological sort + cycle detection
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
  const order = [];
  while (q.length > 0) {
    const id = q.shift();
    order.push(id);
    for (const nxt of adj.get(id)) {
      const nextDeg = inDegree.get(nxt) - 1;
      inDegree.set(nxt, nextDeg);
      if (nextDeg === 0) q.push(nxt);
    }
  }
  if (order.length !== steps.length) {
    errors.push('Cycle detected in DAG dependencies.');
    return { valid: false, errors, order: [] };
  }
  return { valid: true, errors: [], order };
}

export function topologicalSort(steps = []) {
  const res = validateDagSteps(steps);
  if (!res.valid) throw new Error(`Invalid DAG: ${res.errors.join(' ')}`);
  return res.order;
}

function runWithTimeout(promiseFactory, timeoutMs, stepId, signal) {
  if (!timeoutMs || timeoutMs <= 0) return promiseFactory();
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      const err = new Error(`Step "${stepId}" timed out after ${timeoutMs}ms.`);
      err.code = 'STEP_TIMEOUT';
      reject(err);
    }, timeoutMs);

    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const err = new Error('Workflow aborted.');
      err.code = 'ABORTED';
      reject(err);
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });

    Promise.resolve()
      .then(promiseFactory)
      .then(
        (val) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (signal) signal.removeEventListener('abort', onAbort);
          resolve(val);
        },
        (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (signal) signal.removeEventListener('abort', onAbort);
          reject(err);
        }
      );
  });
}

function sleepAbortable(ms, signal) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const err = new Error('Workflow aborted.');
      err.code = 'ABORTED';
      reject(err);
      return;
    }
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      const err = new Error('Workflow aborted.');
      err.code = 'ABORTED';
      reject(err);
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Executes a DAG of steps with:
 *  - Strictly bounded parallel execution of independent ready steps (`concurrency >= 1`)
 *  - Zero busy-spinning (tracks all active promises cleanly)
 *  - Crash-resumable atomic JSON checkpointing (`checkpointFile`) with unique temp filenames
 *  - Per-step retry with linear/exponential backoff (`retries`, `retryDelayMs`) & `timeoutMs`
 *  - Optional conditional execution (`step.when({ context, outputs })`) -> `skipped` state
 *  - Optional `continueOnError` mode to execute all unaffected branches and collect failures
 *  - Live `onProgress` telemetry hook + clean `AbortSignal` cancellation
 */
export async function runDagWorkflow({
  runId = `run_${Date.now().toString(36)}`,
  steps = [],
  context = {},
  concurrency = 4,
  checkpointFile = null,
  continueOnError = false,
  signal = null,
  onProgress = null,
} = {}) {
  const check = validateDagSteps(steps);
  if (!check.valid) throw new Error(`Invalid DAG: ${check.errors.join(' ')}`);

  const maxConcurrency = Math.max(1, Math.floor(Number(concurrency) || 1));
  const outputs = {};
  const stepStates = {};
  const errors = {};

  if (checkpointFile && fs.existsSync(checkpointFile)) {
    try {
      const saved = JSON.parse(fs.readFileSync(checkpointFile, 'utf8'));
      if (saved && saved.runId === runId && saved.outputs) {
        Object.assign(outputs, saved.outputs);
        Object.assign(stepStates, saved.stepStates || {});
      }
    } catch {
      // Ignore corrupt checkpoint and rebuild cleanly
    }
  }

  function saveCheckpoint() {
    if (!checkpointFile) return;
    fs.mkdirSync(path.dirname(checkpointFile), { recursive: true });
    const tmp = `${checkpointFile}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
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

  const finishedStatuses = new Set(['done', 'skipped']);
  const completed = new Set(
    Object.entries(stepStates)
      .filter(([, st]) => finishedStatuses.has(st?.status))
      .map(([id]) => id)
  );
  const failedSet = new Set();
  const pending = new Set(steps.map((s) => s.id).filter((id) => !completed.has(id)));
  const active = new Map(); // stepId -> Promise
  const byId = new Map(steps.map((s) => [s.id, s]));

  const startedAt = performance.now();
  let fatalError = null;
  let peakConcurrency = 0;

  async function executeStep(step) {
    if (signal?.aborted) {
      const err = new Error('Workflow aborted.');
      err.code = 'ABORTED';
      throw err;
    }

    if (typeof step.when === 'function') {
      const shouldRun = await step.when({ context, outputs: { ...outputs } });
      if (!shouldRun) {
        stepStates[step.id] = { status: 'skipped', attempts: 0, durationMs: 0 };
        completed.add(step.id);
        saveCheckpoint();
        emit({ type: 'step_skipped', stepId: step.id });
        return;
      }
    }

    const maxAttempts = Math.max(1, Math.floor(Number(step.retries || 0)) + 1);
    const delayMs = Math.max(0, Number(step.retryDelayMs ?? 15));
    const timeoutMs = Math.max(0, Number(step.timeoutMs || 0));
    const t0 = performance.now();

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      if (signal?.aborted) {
        const err = new Error('Workflow aborted.');
        err.code = 'ABORTED';
        throw err;
      }
      emit({ type: 'step_started', stepId: step.id, attempt });
      try {
        const result = await runWithTimeout(
          () => step.run({ context, outputs: { ...outputs }, signal, attempt }),
          timeoutMs,
          step.id,
          signal
        );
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
          stepStates[step.id] = {
            status: 'failed',
            attempts: attempt,
            code: err?.code || 'STEP_ERROR',
            error: err?.message || String(err),
            durationMs: Number((performance.now() - t0).toFixed(2)),
          };
          errors[step.id] = stepStates[step.id].error;
          failedSet.add(step.id);
          saveCheckpoint();
          emit({ type: 'step_failed', stepId: step.id, error: stepStates[step.id].error });
          throw err;
        }
        emit({ type: 'step_retrying', stepId: step.id, attempt, nextAttempt: attempt + 1, error: err?.message || String(err) });
        if (delayMs > 0) await sleepAbortable(delayMs * attempt, signal);
      }
    }
  }

  while (pending.size > 0 || active.size > 0) {
    if (fatalError && !continueOnError) {
      if (active.size > 0) await Promise.allSettled([...active.values()]);
      break;
    }

    // Mark any pending steps whose upstream dependency failed as blocked when continueOnError is true
    if (failedSet.size > 0) {
      for (const id of [...pending]) {
        const step = byId.get(id);
        if ((step.dependsOn || []).some((dep) => failedSet.has(dep))) {
          pending.delete(id);
          stepStates[id] = { status: 'blocked', attempts: 0, error: 'Upstream dependency failed.' };
          failedSet.add(id);
          emit({ type: 'step_blocked', stepId: id });
        }
      }
    }

    const availableSlots = maxConcurrency - active.size;
    if (availableSlots > 0 && (!fatalError || continueOnError)) {
      const ready = [...pending]
        .map((id) => byId.get(id))
        .filter((s) => (s.dependsOn || []).every((dep) => completed.has(dep)))
        .slice(0, availableSlots);

      for (const step of ready) {
        pending.delete(step.id);
        const p = executeStep(step)
          .catch((err) => {
            if (!fatalError) fatalError = err;
          })
          .finally(() => {
            active.delete(step.id);
          });
        active.set(step.id, p);
        if (active.size > peakConcurrency) peakConcurrency = active.size;
      }
    }

    if (active.size === 0) break;
    await Promise.race([...active.values()]);
  }

  if (fatalError && !continueOnError) throw fatalError;

  return {
    ok: Object.keys(errors).length === 0,
    runId,
    durationMs: Number((performance.now() - startedAt).toFixed(2)),
    peakConcurrency,
    outputs,
    stepStates,
    errors,
  };
}
