import test from 'node:test';
import assert from 'node:assert/strict';
import { createCrudCollection } from '../src/index.mjs';

test('crud-store bulkCreate is atomic on validation failure and update rejects clearing required fields', async () => {
  const col = await createCrudCollection({
    name: 'tasks',
    columns: [
      { key: 'title', label: 'Title', type: 'text', required: true },
      { key: 'priority', label: 'Priority', type: 'number', defaultValue: 1 },
    ],
  });

  // Third item missing required title -> ZERO items should be persisted
  assert.throws(
    () => col.bulkCreate([{ title: 'A' }, { title: 'B' }, { title: '' }]),
    (err) => err.statusCode === 400
  );
  assert.equal(col.list().totalRows, 0);

  const created = col.create({ title: 'Valid task' });
  assert.throws(
    () => col.update(created.id, { title: '   ' }),
    (err) => err.statusCode === 400
  );
  assert.equal(col.get(created.id).title, 'Valid task');
});
