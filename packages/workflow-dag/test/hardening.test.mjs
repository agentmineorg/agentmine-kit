import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createResourceMutex, validateDagSteps, topologicalSort, runDagWorkflow } from '../src/index.mjs';

test('workflow-dag strictly enforces concurrency bound under parallel fan-out', async () => {
  let active = 0;
  let observedMax = 0;
  const steps = Array.from({ length: 10 }, (_, i) => ({
    id: `s${i}`,
    run: async () => {
      active += 1;
      observedMax = Math.max(observedMax, active);
      await new Promise((r) => setTimeout(r, 12));
      active -= 1;
      return i;
    },
  }));
  const res = await runDagWorkflow({ steps, concurrency: 3 });
  assert.equal(res.ok, true);
  assert.ok(observedMax <= 3, `Expected max concurrency <= 3, got ${observedMax}`);
  assert.ok(res.peakConcurrency <= 3);
  assert.equal(Object.keys(res.outputs).length, 10);
});

test('workflow-dag enforces per-step timeoutMs, conditional when skip, and continueOnError', async () => {
  const res = await runDagWorkflow({
    continueOnError: true,
    concurrency: 2,
    steps: [
      { id: 'ok1', run: async () => 'good' },
      { id: 'skipped', dependsOn: ['ok1'], when: () => false, run: async () => 'never' },
      {
        id: 'slow',
        timeoutMs: 25,
        run: async () => {
          await new Promise((r) => setTimeout(r, 120));
          return 'late';
        },
      },
      { id: 'downstream_of_slow', dependsOn: ['slow'], run: async () => 'blocked' },
      { id: 'independent', dependsOn: ['skipped'], run: async () => 'still_runs' },
    ],
  });
  assert.equal(res.ok, false);
  assert.equal(res.stepStates.ok1.status, 'done');
  assert.equal(res.stepStates.skipped.status, 'skipped');
  assert.equal(res.stepStates.slow.status, 'failed');
  assert.equal(res.stepStates.slow.code, 'STEP_TIMEOUT');
  assert.equal(res.stepStates.downstream_of_slow.status, 'blocked');
  assert.equal(res.stepStates.independent.status, 'done');
  assert.equal(res.outputs.independent, 'still_runs');
});

test('workflow-dag aborts cleanly via AbortSignal during retry backoff', async () => {
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 20);
  await assert.rejects(
    () =>
      runDagWorkflow({
        signal: ac.signal,
        steps: [
          {
            id: 'flaky',
            retries: 5,
            retryDelayMs: 200,
            run: async () => {
              throw new Error('transient');
            },
          },
        ],
      }),
    (err) => err.code === 'ABORTED'
  );
});

test('workflow-dag validates self-dependency, duplicate deps, missing run fn, and computes topologicalSort', () => {
  const bad = validateDagSteps([
    { id: 'a', dependsOn: ['a', 'a'], run: () => 1 },
    { id: 'b' },
  ]);
  assert.equal(bad.valid, false);
  assert.ok(bad.errors.some((e) => e.includes('depend on itself')));
  assert.ok(bad.errors.some((e) => e.includes('duplicate dependency')));
  assert.ok(bad.errors.some((e) => e.includes('run function')));

  const order = topologicalSort([
    { id: 'c', dependsOn: ['b'], run: () => 3 },
    { id: 'a', run: () => 1 },
    { id: 'b', dependsOn: ['a'], run: () => 2 },
  ]);
  assert.deepEqual(order, ['a', 'b', 'c']);
});

test('createResourceMutex handles timeout without deadlocking subsequent waiters', async () => {
  const mutex = createResourceMutex();
  const order = [];
  const p1 = mutex.withLock('gpu', async () => {
    order.push('first-start');
    await new Promise((r) => setTimeout(r, 60));
    order.push('first-end');
    return 1;
  });
  const p2 = mutex
    .withLock('gpu', async () => {
      order.push('second-should-not-run');
    }, { timeoutMs: 15 })
    .catch((err) => err.code);
  const p3 = mutex.withLock('gpu', async () => {
    order.push('third-ran');
    return 3;
  });

  const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
  assert.equal(r1, 1);
  assert.equal(r2, 'LOCK_TIMEOUT');
  assert.equal(r3, 3);
  assert.deepEqual(order, ['first-start', 'first-end', 'third-ran']);
  assert.equal(mutex.pendingCount('gpu'), 0);
});

test('workflow-dag checkpointing survives parallel completions without tmp file collisions', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-dag-'));
  const cp = path.join(dir, 'run.json');
  try {
    const steps = Array.from({ length: 6 }, (_, i) => ({
      id: `p${i}`,
      run: async () => ({ idx: i }),
    }));
    const res = await runDagWorkflow({ runId: 'parallel-cp', steps, concurrency: 6, checkpointFile: cp });
    assert.equal(res.ok, true);
    const saved = JSON.parse(fs.readFileSync(cp, 'utf8'));
    assert.equal(Object.keys(saved.outputs).length, 6);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
