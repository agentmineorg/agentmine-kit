import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildInVmDeadmanPython,
  ColabBenchmarkStore,
  resolveOptimalColabGpu,
  runColabBatchJob,
  sweepOrphanedColabSessions,
} from '../src/index.mjs';

test('resolveOptimalColabGpu defaults to T4 for best measured cost-benefit', () => {
  const auto = resolveOptimalColabGpu({ preference: 'auto', itemCount: 3 });
  assert.equal(auto.gpu, 'T4');
  assert.equal(auto.cuPerHour, 2.0);

  const speed = resolveOptimalColabGpu({ preference: 'auto', priority: 'speed' });
  assert.equal(speed.gpu, 'L4');
});

test('buildInVmDeadmanPython generates runtime.unassign self-shutdown code', () => {
  const py = buildInVmDeadmanPython({ maxWallSec: 600, postTaskGraceSec: 120 });
  assert.match(py, /google\.colab import runtime/);
  assert.match(py, /runtime\.unassign\(\)/);
  assert.match(py, /max_sec=600/);
});

test('sweepOrphanedColabSessions stops orphaned managed GPUs while sparing personal notebooks and active jobs', async () => {
  const stopped = [];
  const mockRun = async (_bin, args) => {
    if (args[0] === 'usage') return { stdout: JSON.stringify({ compute_units_balance: 1200 }), stderr: '' };
    if (args[0] === 'sessions') {
      return {
        stdout: JSON.stringify([
          { name: 'my-personal-notebook', created_at: '2026-12-09T10:00:00Z' },
          { name: 'am-gpu-active', created_at: '2026-12-09T17:58:00Z' },
          { name: 'am-gpu-orphan', created_at: '2026-12-09T17:00:00Z' },
        ]),
        stderr: '',
      };
    }
    if (args[0] === 'stop') {
      stopped.push(args[2]);
      return { stdout: 'stopped', stderr: '' };
    }
    return { stdout: '', stderr: '' };
  };

  const res = await sweepOrphanedColabSessions({
    prefix: 'am-gpu-',
    activeSessionNames: new Set(['am-gpu-active']),
    nowMs: Date.parse('2026-12-09T18:00:00Z'),
    runCommand: mockRun,
  });

  assert.deepEqual(res.stopped, ['am-gpu-orphan']);
  assert.deepEqual(stopped, ['am-gpu-orphan']);
  assert.equal(res.spared.length, 2);
});

test('runColabBatchJob executes 1 short exec per item and ALWAYS stops VM in finally even on error', async () => {
  const calls = [];
  const mockRun = async (_bin, args) => {
    calls.push(args);
    if (args[0] === 'exec' && args.includes('ITEM_ID=bad')) {
      throw new Error('simulated GPU exec error');
    }
    return { stdout: 'ok', stderr: '' };
  };

  await assert.rejects(
    () =>
      runColabBatchJob({
        items: [{ id: 'good' }, { id: 'bad' }],
        scriptPath: '/tmp/fake.py',
        buildItemEnv: (item) => ({ ITEM_ID: item.id }),
        runCommand: mockRun,
      }),
    /simulated GPU exec error/
  );

  assert.equal(calls[0][0], 'start');
  assert.equal(calls[1][0], 'exec');
  assert.equal(calls[2][0], 'exec');
  assert.equal(calls[calls.length - 1][0], 'stop');
});

test('ColabBenchmarkStore computes rolling averages and per-GPU batch groups', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'colab-bench-'));
  const store = new ColabBenchmarkStore(path.join(tmpDir, 'bench.json'));
  store.record({ gpu: 'T4', batch_size: 1, boot_ms: 4000, shutdown_ms: 1300, avg_infer_ms: 340000, total_ms: 360000, total_cu: 0.2005, cu_per_item: 0.2005, item_ids: ['a'] });
  store.record({ gpu: 'L4', batch_size: 3, boot_ms: 44500, shutdown_ms: 1320, avg_infer_ms: 166500, total_ms: 612000, total_cu: 0.8148, cu_per_item: 0.2716, item_ids: ['b', 'c', 'd'] });

  const summary = store.getSummary();
  assert.equal(summary.rolling_window, 2);
  assert.equal(summary.groups.length, 2);
  assert.equal(summary.groups.find((g) => g.key === 'L4_N3').item_ids.length, 3);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
