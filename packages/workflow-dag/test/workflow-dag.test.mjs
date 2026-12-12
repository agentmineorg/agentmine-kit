import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createResourceMutex, runDagWorkflow, validateDagSteps } from '../src/index.mjs';

test('workflow-dag runs parallel steps, retries, resumes from checkpoints, and rejects cycles', async () => {
  assert.equal(
    validateDagSteps([
      { id: 'a', dependsOn: ['b'] },
      { id: 'b', dependsOn: ['a'] },
    ]).valid,
    false
  );

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-dag-'));
  const ckpt = path.join(dir, 'run.json');
  let fetchCalls = 0;
  let flakyAttempts = 0;

  try {
    const steps = [
      { id: 'fetch_a', run: async () => { fetchCalls += 1; return 10; } },
      { id: 'fetch_b', run: async () => 25 },
      {
        id: 'combine',
        dependsOn: ['fetch_a', 'fetch_b'],
        retries: 1,
        retryDelayMs: 5,
        run: async ({ outputs }) => {
          flakyAttempts += 1;
          if (flakyAttempts === 1) throw new Error('transient error');
          return outputs.fetch_a + outputs.fetch_b;
        },
      },
    ];

    const r1 = await runDagWorkflow({ runId: 'job_42', steps, checkpointFile: ckpt });
    assert.equal(r1.ok, true);
    assert.equal(r1.outputs.combine, 35);
    assert.equal(fetchCalls, 1);

    // Re-running with the same runId resumes from checkpoint without re-running completed steps!
    const r2 = await runDagWorkflow({ runId: 'job_42', steps, checkpointFile: ckpt });
    assert.equal(r2.outputs.combine, 35);
    assert.equal(fetchCalls, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('createResourceMutex strictly serializes concurrent callers FIFO', async () => {
  const mutex = createResourceMutex();
  const order = [];
  await Promise.all([
    mutex.withLock('chrome', async () => {
      order.push('start-1');
      await new Promise((r) => setTimeout(r, 20));
      order.push('end-1');
    }),
    mutex.withLock('chrome', async () => {
      order.push('start-2');
      order.push('end-2');
    }),
  ]);
  assert.deepEqual(order, ['start-1', 'end-1', 'start-2', 'end-2']);
});
