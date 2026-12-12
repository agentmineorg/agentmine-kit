# @agentmine/workflow-dag

> Zero-dependency Layer-1 ($0) resilient DAG pipeline runner with parallel stages, retries, crash-resumable checkpoints, FIFO resource mutex, and AbortSignal cancellation.

- **Layer:** `L1 ($0 tokens)` · **Zero external runtime dependencies**
- **Source:** 1 file(s), 429 LOC · **Tests:** 2 test suite(s), 209 LOC
- **Entry:** `./src/index.mjs`

## Quick Start (Runnable Example)

Run directly from this package directory:

```bash
node packages/workflow-dag/examples/basic.mjs
```

```js
import { runDagWorkflow, topologicalSort, createResourceMutex } from '@agentmine/workflow-dag';

const steps = [
  { id: 'fetch', run: async () => ({ items: 12 }) },
  { id: 'score', dependsOn: ['fetch'], run: async ({ outputs }) => ({ scored: outputs.fetch.items }) },
  { id: 'enrich', dependsOn: ['fetch'], run: async ({ outputs }) => ({ enriched: outputs.fetch.items }) },
  {
    id: 'publish',
    dependsOn: ['score', 'enrich'],
    run: async ({ outputs }) => ({ total: outputs.score.scored + outputs.enrich.enriched }),
  },
];

const mutex = createResourceMutex();
const result = await mutex.withLock('demo-pipeline', () =>
  runDagWorkflow({ runId: 'demo-run', steps, concurrency: 2 })
);

console.log({
  order: topologicalSort(steps),
  ok: result.ok,
  peakConcurrency: result.peakConcurrency,
  finalOutput: result.outputs.publish,
});
```

## Exported API (4)

| Export | Type |
|---|---|
| `createResourceMutex` | function |
| `runDagWorkflow` | function |
| `topologicalSort` | function |
| `validateDagSteps` | function |

## Testing

```bash
node --test packages/workflow-dag/test/*.test.mjs
```
