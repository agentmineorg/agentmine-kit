import { runDataQuery, exportToCsv } from '../src/index.mjs';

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
