import { createCrudCollection } from '../src/index.mjs';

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
