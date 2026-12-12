import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCrudCollection, wrapDoSql } from '../src/index.mjs';

const COLS = [
  { key: 'title', label: 'Title', type: 'text', required: true },
  { key: 'category', label: 'Category', type: 'enum', options: ['auth', 'data', 'ui'], defaultValue: 'data' },
  { key: 'priority', label: 'Priority', type: 'number', defaultValue: 1 },
  { key: 'active', label: 'Active', type: 'boolean', defaultValue: true },
];

test('crud-store supports full single + batch CRUD, undo, owner isolation, and SQLite persistence', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-crud-'));
  const dbPath = path.join(dir, 'test.sqlite');
  try {
    const col = await createCrudCollection({
      name: 'capabilities',
      columns: COLS,
      backend: 'sqlite',
      filePath: dbPath,
    });

    // Single Create + Read + Update
    const r1 = col.create({ title: 'SSO Session Middleware', category: 'auth', priority: 10 });
    assert.equal(col.get(r1.id).title, 'SSO Session Middleware');
    col.update(r1.id, { priority: 20 });
    assert.equal(col.get(r1.id).priority, 20);

    // Batch Create + Batch Update + Bounded Query
    const bulk = col.bulkCreate([
      { title: 'Data Grid', category: 'ui', priority: 5 },
      { title: 'KV Cache', category: 'data', priority: 8 },
      { title: 'RBAC Guard', category: 'auth', priority: 15 },
    ]);
    assert.equal(bulk.count, 3);

    const upd = col.bulkUpdate(
      bulk.created.map((r) => r.id),
      { active: false }
    );
    assert.equal(upd.count, 3);
    assert.equal(col.get(bulk.created[0].id).active, false);

    // Undo batch update restores previous active=true
    const u1 = col.undo();
    assert.equal(u1.undone, true);
    assert.equal(col.get(bulk.created[0].id).active, true);

    // Bounded pagination + search + filter + sort
    const page1 = col.list({ filters: { category: 'auth' }, sorts: [{ key: 'priority', dir: 'desc' }], page: 1, pageSize: 1 });
    assert.equal(page1.filteredCount, 2);
    assert.equal(page1.pageRows.length, 1);
    assert.equal(page1.pageRows[0].priority, 20);

    // Owner isolation (owner:qa-bot sees 0 founder records)
    assert.equal(col.list({ ownerId: 'owner:qa-bot' }).totalRows, 0);
    col.create({ title: 'QA Bot Only', category: 'ui' }, { ownerId: 'owner:qa-bot' });
    assert.equal(col.list({ ownerId: 'owner:qa-bot' }).totalRows, 1);
    assert.equal(col.list({ ownerId: 'owner:founder' }).totalRows, 4);

    // Batch Delete + Undo restores deleted records
    const delIds = [bulk.created[0].id, bulk.created[1].id];
    const delRes = col.bulkDelete(delIds);
    assert.equal(delRes.count, 2);
    assert.equal(col.list().totalRows, 2);
    col.undo();
    assert.equal(col.list().totalRows, 4);

    // Export CSV
    const csv = col.exportData({ format: 'csv' });
    assert.match(csv.body, /Title,Category,Priority,Active/);
    assert.match(csv.body, /SSO Session Middleware/);

    col.close();

    // Reopen SQLite file and verify persistence
    const col2 = await createCrudCollection({ name: 'capabilities', columns: COLS, backend: 'sqlite', filePath: dbPath });
    assert.equal(col2.list().totalRows, 4);
    col2.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('wrapDoSql adapts Cloudflare Durable Object SQL storage to node:sqlite interface', () => {
  const rows = [];
  const fakeDoSql = {
    exec(sql, ...args) {
      if (sql.includes('INSERT')) rows.push({ id: args[0] });
      return {
        rowsWritten: 1,
        toArray: () => rows,
      };
    },
  };
  const wrapped = wrapDoSql(fakeDoSql);
  assert.equal(wrapped.prepare('INSERT INTO t VALUES (?)').run('x1').changes, 1);
  assert.equal(wrapped.prepare('SELECT * FROM t').get().id, 'x1');
  assert.equal(wrapped.prepare('SELECT * FROM t').all().length, 1);
});
