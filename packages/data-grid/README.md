# @agentmine/data-grid

> Zero-dependency Layer-1 SQL-for-humans data engine & progressive-disclosure UI for tables and mobile card lists: universal search, typed column filters, multi-column sort, group-by aggregates, configurable pagination, bulk actions, and CSV/JSON export.

- **Layer:** `L1 ($0 tokens)` · **Zero external runtime dependencies**
- **Source:** 4 file(s), 2379 LOC · **Tests:** 2 test suite(s), 134 LOC
- **Entry:** `./src/index.mjs`

## Quick Start (Runnable Example)

Run directly from this package directory:

```bash
node packages/data-grid/examples/basic.mjs
```

```js
import { runDataQuery, exportToCsv } from '@agentmine/data-grid';

const columns = [
  { key: 'name', label: 'Package', type: 'text' },
  { key: 'layer', label: 'Layer', type: 'enum' },
  { key: 'tests', label: 'Tests', type: 'number' },
];

const rows = [
  { name: 'workflow-dag', layer: 'L1', tests: 8 },
  { name: 'secrets-local', layer: 'L1', tests: 8 },
  { name: 'webauthn-totp', layer: 'L1', tests: 6 },
  { name: 'ai-router', layer: 'L1', tests: 6 },
];

const query = runDataQuery(rows, {
  columns,
  filters: { layer: 'L1' },
  sorts: [{ key: 'tests', dir: 'desc' }],
  page: 1,
  pageSize: 2,
});

const csv = exportToCsv(query.pageRows, columns);
console.log({
  totalRows: query.totalRows,
  pageRows: query.pageRows.map((r) => r.name),
  csvPreview: csv.split('\n')[0],
});
```

## Exported API (6)

| Export | Type |
|---|---|
| `compareValues` | function |
| `createDataGrid` | function |
| `exportToCsv` | function |
| `exportToJson` | function |
| `matchesColumnFilter` | function |
| `runDataQuery` | function |

## Testing

```bash
node --test packages/data-grid/test/*.test.mjs
```
