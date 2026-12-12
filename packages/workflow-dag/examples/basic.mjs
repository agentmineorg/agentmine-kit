import { runDagWorkflow, topologicalSort, createResourceMutex } from '../src/index.mjs';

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
