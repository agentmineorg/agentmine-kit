import test from 'node:test';
import assert from 'node:assert/strict';
import { runDataQuery } from '../src/index.mjs';

test('runDataQuery computes GROUP BY across ALL filtered rows BEFORE LIMIT pagination and supports M:N arrays', () => {
  const columns = [
    { key: 'name', label: 'Package', type: 'text' },
    { key: 'category', label: 'Category', type: 'enum', groupable: true },
    { key: 'demoApps', label: 'Demo Apps', type: 'text', groupable: true, multiValue: true },
    { key: 'loc', label: 'LOC', type: 'number' },
  ];

  // 10 rows total, pageSize = 2 -> GROUP BY MUST still count all rows across pages!
  const rows = [
    { name: 'pkg1', category: 'Core', demoApps: ['MCP Lab', 'Security Lab'], loc: 100 },
    { name: 'pkg2', category: 'AI', demoApps: ['Router Lab'], loc: 200 },
    { name: 'pkg3', category: 'Security', demoApps: ['Security Lab'], loc: 150 },
    { name: 'pkg4', category: 'Core', demoApps: ['MCP Lab'], loc: 300 },
    { name: 'pkg5', category: 'Core', demoApps: ['Content Lab'], loc: 400 },
  ];

  const byCat = runDataQuery(rows, { columns, groupBy: 'category', page: 1, pageSize: 2 });
  const coreGrp = byCat.groups.find((g) => g.groupValue === 'Core');
  assert.equal(coreGrp.count, 3, 'Core group must count all 3 rows even when pageSize=2');
  assert.equal(coreGrp.aggregates.loc.sum, 800);

  // M:N grouping on array field puts pkg1 into BOTH MCP Lab and Security Lab
  const byDemo = runDataQuery(rows, { columns, groupBy: 'demoApps', page: 1, pageSize: 2 });
  const mcpGrp = byDemo.groups.find((g) => g.groupValue === 'MCP Lab');
  const secGrp = byDemo.groups.find((g) => g.groupValue === 'Security Lab');
  assert.equal(mcpGrp.count, 2);
  assert.equal(secGrp.count, 2);
});
