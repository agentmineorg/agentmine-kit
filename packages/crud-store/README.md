# @agentmine/crud-store

> Portable Layer-1 ($0) single + batch CRUD store (Memory, JSON, node:sqlite, Cloudflare DO SQLite) with bounded queries, owner partitioning, undo stack, and REST router.

- **Layer:** `L1 ($0 tokens)` · **Zero external runtime dependencies**
- **Source:** 1 file(s), 588 LOC · **Tests:** 2 test suite(s), 132 LOC
- **Entry:** `./src/index.mjs`

## Quick Start (Runnable Example)

Run directly from this package directory:

```bash
node packages/crud-store/examples/basic.mjs
```

```js
import { createCrudCollection } from '@agentmine/crud-store';

const tasks = await createCrudCollection({
  name: 'tasks',
  idPrefix: 'tsk',
  columns: [
    { key: 'title', label: 'Title', type: 'text', required: true },
    { key: 'status', label: 'Status', type: 'enum', options: ['todo', 'doing', 'done'], defaultValue: 'todo' },
    { key: 'points', label: 'Points', type: 'number', defaultValue: 3 },
  ],
});

const created = tasks.bulkCreate([
  { title: 'Harden packages', status: 'done', points: 8 },
  { title: 'Build Playground', status: 'doing', points: 5 },
  { title: 'Run live QA', status: 'todo', points: 3 },
]);

tasks.bulkUpdate(
  created.created.map((r) => r.id),
  { status: 'done' }
);
const afterBulk = tasks.list({ filters: { status: 'done' } });
tasks.undo();
const afterUndo = tasks.list({ filters: { status: 'done' } });

console.log({
  createdCount: created.count,
  doneAfterBulkUpdate: afterBulk.filteredCount,
  doneAfterOneTapUndo: afterUndo.filteredCount,
});
```

## Exported API (4)

| Export | Type |
|---|---|
| `createCrudCollection` | function |
| `createCrudHttpHandler` | function |
| `createRecordId` | function |
| `wrapDoSql` | function |

## Testing

```bash
node --test packages/crud-store/test/*.test.mjs
```
