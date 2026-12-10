import test from 'node:test';
import assert from 'node:assert/strict';
import {
  runDataQuery,
  exportToCsv,
  exportToJson,
} from '../src/query-engine.mjs';

const COLUMNS = [
  { key: 'domain', label: 'Site', type: 'text' },
  { key: 'level', label: 'Mode', type: 'enum' },
  { key: 'hits', label: 'Hits', type: 'number' },
  { key: 'enabled', label: 'Active', type: 'boolean' },
  { key: 'updatedAt', label: 'Updated', type: 'date' },
];

const ROWS = [
  { domain: 'flow.google.com', level: 'autonomous', hits: 42, enabled: true, updatedAt: '2026-12-10T14:00:00Z' },
  { domain: 'labs.google', level: 'autonomous', hits: 18, enabled: true, updatedAt: '2026-12-10T13:30:00Z' },
  { domain: 'aistudio.google.com', level: 'confirm', hits: 7, enabled: true, updatedAt: '2026-12-09T10:00:00Z' },
  { domain: 'x.com', level: 'confirm', hits: 100, enabled: true, updatedAt: '2026-12-10T14:20:00Z' },
  { domain: 'github.com', level: 'blocked', hits: 0, enabled: false, updatedAt: '2026-12-01T08:00:00Z' },
];

test('runDataQuery supports universal search + typed WHERE filters (text, enum, number, boolean, date)', () => {
  // Universal multi-term search
  const s1 = runDataQuery(ROWS, { columns: COLUMNS, search: 'google autonomous' });
  assert.deepEqual(s1.filteredRows.map((r) => r.domain), ['flow.google.com', 'labs.google']);

  // Typed enum + number range filter
  const s2 = runDataQuery(ROWS, {
    columns: COLUMNS,
    filters: {
      level: ['autonomous', 'confirm'],
      hits: { min: 10, max: 50 },
      enabled: true,
    },
  });
  assert.deepEqual(s2.filteredRows.map((r) => r.domain), ['flow.google.com', 'labs.google']);

  // Date lastMinutes filter
  const s3 = runDataQuery(ROWS, {
    columns: COLUMNS,
    filters: {
      updatedAt: { lastMinutes: 60, nowMs: Date.parse('2026-12-10T14:30:00Z') },
    },
  });
  assert.deepEqual(s3.filteredRows.map((r) => r.domain), ['flow.google.com', 'labs.google', 'x.com']);
});

test('runDataQuery supports multi-column ORDER BY, GROUP BY + aggregates, and LIMIT/OFFSET pagination', () => {
  // Multi-column sort: level ASC, hits DESC
  const sorted = runDataQuery(ROWS, {
    columns: COLUMNS,
    sorts: [
      { key: 'level', dir: 'asc' },
      { key: 'hits', dir: 'desc' },
    ],
    page: 1,
    pageSize: 3,
  });
  assert.equal(sorted.totalRows, 5);
  assert.equal(sorted.totalPages, 2);
  assert.deepEqual(sorted.pageRows.map((r) => r.domain), ['flow.google.com', 'labs.google', 'github.com']);

  // Page 2
  const page2 = runDataQuery(ROWS, {
    columns: COLUMNS,
    sorts: [{ key: 'hits', dir: 'desc' }],
    page: 2,
    pageSize: 2,
  });
  assert.equal(page2.startIndex, 2);
  assert.equal(page2.endIndex, 4);
  assert.deepEqual(page2.pageRows.map((r) => r.domain), ['labs.google', 'aistudio.google.com']);

  // GROUP BY level with numeric aggregates
  const grouped = runDataQuery(ROWS, {
    columns: COLUMNS,
    groupBy: 'level',
    pageSize: 50,
  });
  assert.equal(grouped.groups.length, 3);
  const autoGrp = grouped.groups.find((g) => g.groupValue === 'autonomous');
  assert.equal(autoGrp.count, 2);
  assert.equal(autoGrp.aggregates.hits.sum, 60);
  assert.equal(autoGrp.aggregates.hits.avg, 30);
});

test('exportToCsv and exportToJson produce valid RFC-4180 CSV and projected JSON', () => {
  const csv = exportToCsv(
    [{ domain: 'a,"b".com', level: 'confirm', hits: 3 }],
    [{ key: 'domain', label: 'Site' }, { key: 'level', label: 'Mode' }]
  );
  assert.equal(csv, 'Site,Mode\n"a,""b"".com",confirm');

  const json = JSON.parse(exportToJson(ROWS.slice(0, 1), [{ key: 'domain' }, { key: 'level' }]));
  assert.deepEqual(json, [{ domain: 'flow.google.com', level: 'autonomous' }]);
});
