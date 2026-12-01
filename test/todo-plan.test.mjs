import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { todoStore } from '../todos.mjs';
import {
  createsCycle, dayGroup, groupLabel, isBlocked, layoutBlock, NODE, placeTodos, relativeDay, shiftDay, sortGroups, tidyLayout,
  todoCounts, unblockedBy,
} from '../public/todo-model.js';

const temporary = [];
after(() => Promise.all(temporary.map(path => rm(path, { recursive: true, force: true }))));

async function freshStore() {
  const directory = await mkdtemp(join(tmpdir(), 'worklog-plan-'));
  temporary.push(directory);
  const file = join(directory, 'todos.json');
  let time = 1_000_000;
  return { file, store: todoStore({ file, now: () => (time += 1000) }) };
}

const node = (id, dependsOn = [], extra = {}) => ({ id, status: 'todo', dependsOn, group: null, priority: null, ...extra });
const mapOf = items => new Map(items.map(item => [item.id, item]));

test('edges refuse self-links, duplicates and loops', async () => {
  const { store } = await freshStore();
  const a = await store.create({ title: 'A' });
  const b = await store.create({ title: 'B' });
  const c = await store.create({ title: 'C' });
  await store.addBlocker(b.id, a.id);
  await store.addBlocker(c.id, b.id);
  assert.deepEqual((await store.addBlocker(c.id, b.id)).dependsOn, [b.id]);
  await assert.rejects(store.addBlocker(a.id, a.id), { status: 409 });
  await assert.rejects(store.addBlocker(a.id, c.id), { status: 409 });
  await assert.rejects(store.addBlocker(a.id, 'missing'), { status: 404 });
  assert.deepEqual((await store.removeBlocker(c.id, b.id)).dependsOn, []);
  assert.deepEqual((await store.addBlocker(a.id, c.id)).dependsOn, [c.id]);
});

test('deleting a todo removes its edges and undo puts them back', async () => {
  const { store } = await freshStore();
  const a = await store.create({ title: 'A' });
  const b = await store.create({ title: 'B', dependsOn: [a.id] });
  const c = await store.create({ title: 'C', dependsOn: [a.id, b.id] });
  const removed = await store.remove(a.id);
  assert.deepEqual(removed.dependents.sort(), [b.id, c.id].sort());
  const list = await store.list();
  assert.deepEqual(list.find(todo => todo.id === c.id).dependsOn, [b.id]);
  await store.restore(removed.todo, removed.index, removed.dependents);
  const back = await store.list();
  assert.deepEqual(back.find(todo => todo.id === b.id).dependsOn, [a.id]);
  assert.deepEqual(back.find(todo => todo.id === c.id).dependsOn.sort(), [a.id, b.id].sort());
});

test('restoring skips edges that would now form a loop', async () => {
  const { store } = await freshStore();
  const a = await store.create({ title: 'A' });
  const b = await store.create({ title: 'B', dependsOn: [a.id] });
  const removed = await store.remove(a.id);
  const c = await store.create({ title: 'C', dependsOn: [b.id] });
  // A was blocked by nothing, but give it a blocker that depends on it through B.
  await store.restore({ ...removed.todo, dependsOn: [c.id] }, 0, removed.dependents);
  const list = await store.list();
  const restoredA = list.find(todo => todo.id === a.id);
  const restoredB = list.find(todo => todo.id === b.id);
  assert.ok(!(restoredA.dependsOn.includes(c.id) && restoredB.dependsOn.includes(a.id)));
});

test('groups hold todos, keep them when deleted and come back with undo', async () => {
  const { store } = await freshStore();
  const a = await store.create({ title: 'A' });
  const b = await store.create({ title: 'B' });
  const { group } = await store.createGroup({ date: '2026-12-01', members: [a.id] });
  assert.equal(group.name, '');
  assert.equal((await store.list()).find(todo => todo.id === a.id).group, group.id);
  await assert.rejects(store.createGroup({ date: 'tomorrow' }), { status: 400 });
  await assert.rejects(store.update(b.id, { group: 'missing' }), { status: 404 });

  await store.layout({ todos: { [b.id]: { place: { x: 10.4, y: -3 } } } });
  const moved = await store.update(b.id, { group: group.id });
  assert.equal(moved.group, group.id);
  assert.equal(moved.place, null, 'joining a group outside the map lets the map place it');

  await store.updateGroup(group.id, { name: 'Release', date: null });
  const removed = await store.removeGroup(group.id);
  assert.deepEqual(removed.members.sort(), [a.id, b.id].sort());
  assert.ok((await store.list()).every(todo => todo.group === null));
  await store.createGroup({ restore: removed.group, members: removed.members });
  assert.deepEqual((await store.groups()).map(item => [item.id, item.name]), [[group.id, 'Release']]);
  assert.ok((await store.list()).every(todo => todo.group === group.id));
});

test('layout saves positions and membership in one write and skips unknown items', async () => {
  const { store, file } = await freshStore();
  const a = await store.create({ title: 'A', place: { x: 1, y: 2 } });
  const { group } = await store.createGroup({ name: 'Today' });
  const result = await store.layout({
    todos: { [a.id]: { place: { x: 40.6, y: 1e9 }, group: group.id }, gone: { place: { x: 1, y: 1 } } },
    groups: { [group.id]: { place: { x: -5, y: 5 } }, gone: { place: { x: 0, y: 0 } } },
  });
  assert.deepEqual(result.todos[0].place, { x: 41, y: 1_000_000 });
  assert.equal(result.todos[0].group, group.id);
  assert.deepEqual(result.groups[0].place, { x: -5, y: 5 });
  const saved = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(saved.version, 2);
  assert.equal(saved.groups.length, 1);
});

test('a hand-edited file loses broken references and loops instead of failing', async () => {
  const { store, file } = await freshStore();
  await writeFile(file, JSON.stringify({
    version: 2,
    todos: [
      { id: 'a', title: 'A', dependsOn: ['b', 'missing', 'a'], group: 'g' },
      { id: 'b', title: 'B', dependsOn: ['a'], group: 'nope' },
      { id: 'c', title: 'C' },
    ],
    groups: [{ id: 'g', name: 'G', date: 'bad' }, { id: 'h', date: '2026-12-02' }],
  }));
  const list = await store.list();
  const a = list.find(todo => todo.id === 'a');
  const b = list.find(todo => todo.id === 'b');
  assert.deepEqual(a.dependsOn, ['b']);
  assert.deepEqual(b.dependsOn, [], 'the edge closing the loop is dropped');
  assert.equal(a.group, null, 'the group with an invalid date was dropped');
  assert.equal(b.group, null);
  assert.deepEqual(list.find(todo => todo.id === 'c').dependsOn, []);
  assert.deepEqual((await store.groups()).map(group => group.id), ['h']);
});

test('version 1 files load with empty plans', async () => {
  const { store, file } = await freshStore();
  await writeFile(file, JSON.stringify({ version: 1, todos: [{ id: 'a', title: 'A' }] }));
  const [todo] = await store.list();
  assert.deepEqual([todo.dependsOn, todo.group, todo.place], [[], null, null]);
  assert.deepEqual(await store.groups(), []);
});

test('cycle checks follow chains of blockers', () => {
  const byId = mapOf([node('a'), node('b', ['a']), node('c', ['b'])]);
  assert.equal(createsCycle(byId, 'c', 'a'), true);
  assert.equal(createsCycle(byId, 'a', 'a'), true);
  assert.equal(createsCycle(byId, 'a', 'c'), false);
  assert.equal(createsCycle(byId, 'b', 'c'), false);
});

test('blocked and ready are derived from unfinished blockers', () => {
  const items = [node('a', [], { status: 'done' }), node('b', ['a']), node('c', ['b']), node('d', ['b'], { status: 'doing' }), node('e', ['a', 'c'])];
  const byId = mapOf(items);
  assert.equal(isBlocked(byId.get('b'), byId), false);
  assert.equal(isBlocked(byId.get('c'), byId), true);
  const counts = todoCounts(items);
  assert.deepEqual([counts.ready, counts.blocked], [1, 3]);
  assert.deepEqual(unblockedBy('b', items).map(item => item.id), ['c', 'd']);
  assert.deepEqual(unblockedBy('c', items).map(item => item.id), ['e']);
});

test('dated groups take relative labels that roll over', () => {
  assert.equal(shiftDay('2026-12-31', 1), '2027-01-01');
  assert.equal(shiftDay('2026-03-01', -1), '2026-02-28');
  assert.equal(relativeDay('2026-12-01', '2026-12-01'), 'Today');
  assert.equal(relativeDay('2026-12-02', '2026-12-01'), 'Tomorrow');
  assert.equal(relativeDay('2026-11-30', '2026-12-01'), 'Yesterday');
  assert.equal(relativeDay('2026-12-04', '2026-12-01'), 'Fri, Dec 4');
  assert.equal(groupLabel({ name: '', date: '2026-12-01' }, '2026-12-02'), 'Yesterday');
  assert.equal(groupLabel({ name: 'Release', date: '2026-12-01' }, '2026-12-01'), 'Release');
  const groups = [{ id: 'x', date: null, created: 1 }, { id: 'y', date: '2026-12-02', created: 3 }, { id: 'z', date: '2026-12-01', created: 5, name: '' }];
  assert.deepEqual(sortGroups(groups).map(group => group.id), ['z', 'y', 'x']);
  assert.equal(dayGroup(groups, '2026-12-01').id, 'z');
});

test('a block puts each todo after the longest chain of its blockers', () => {
  const byId = mapOf([node('a'), node('b', ['a']), node('c', ['a', 'b']), node('d')]);
  const { positions, w } = layoutBlock(['a', 'b', 'c', 'd'], byId);
  const column = id => positions.get(id).x / (NODE.w + NODE.gapX);
  assert.deepEqual(['a', 'b', 'c', 'd'].map(column), [0, 1, 2, 0]);
  assert.equal(w, 3 * NODE.w + 2 * NODE.gapX);
  const chain = layoutBlock(['a', 'b'], mapOf([node('a'), node('b', ['a'])]));
  assert.equal(chain.positions.get('a').y, chain.positions.get('b').y, 'a single chain stays on one line');
});

test('tidy puts groups on top in date order and never overlaps todos', () => {
  const items = [
    node('a'), node('b', ['a']), node('c', [], { group: 'today' }), node('d', ['c'], { group: 'tomorrow' }),
    node('e'), node('f'), node('g', ['e']),
  ];
  const byId = mapOf(items);
  const groups = [{ id: 'tomorrow', date: '2026-12-02', created: 2 }, { id: 'today', date: '2026-12-01', created: 3 }, { id: 'empty', date: null, created: 1 }];
  const { todos, groups: frames } = tidyLayout({ ids: items.map(item => item.id), byId, groups });
  assert.equal(todos.size, items.length);
  assert.ok(frames.get('today').x < frames.get('tomorrow').x);
  assert.ok(frames.get('tomorrow').x < frames.get('empty').x);
  assert.ok(todos.get('a').y > todos.get('c').y, 'ungrouped work sits below the groups');
  assert.ok(todos.get('f').y > todos.get('a').y, 'loose todos come after connected work');
  const rects = [...todos.values()].map(at => ({ ...at, w: NODE.w, h: NODE.h }));
  for (const [i, one] of rects.entries()) {
    for (const other of rects.slice(i + 1)) {
      const overlap = one.x < other.x + other.w && one.x + one.w > other.x && one.y < other.y + other.h && one.y + one.h > other.y;
      assert.equal(overlap, false);
    }
  }
});

test('new todos are placed beside their blockers, inside their group or below everything', () => {
  const items = [node('a'), node('b', ['a']), node('c', [], { group: 'g' }), node('d', [], { group: 'g' }), node('e'), node('f', [], { group: 'empty' })];
  const byId = mapOf(items);
  const placed = new Map([
    ['a', { x: 0, y: 0, w: NODE.w, h: NODE.h }],
    ['c', { x: 600, y: 0, w: NODE.w, h: NODE.h }],
  ]);
  const frames = new Map([['empty', { x: 1200, y: 400 }]]);
  const result = placeTodos(['b', 'd', 'e', 'f'], byId, placed, frames);
  assert.ok(result.get('b').x > NODE.w, 'right of its blocker');
  assert.equal(result.get('d').x, 600);
  assert.ok(result.get('d').y > NODE.h, 'under the other group member');
  assert.ok(result.get('e').y > NODE.h, 'below the existing content');
  assert.ok(result.get('f').x > 1200 && result.get('f').y > 400, 'inside the empty group frame');
});

test('ungrouped work waiting on grouped todos is placed to their right', () => {
  const items = [node('a', [], { group: 'today' }), node('b', ['a']), node('c', ['b'])];
  const { todos } = tidyLayout({ ids: ['a', 'b', 'c'], byId: mapOf(items), groups: [{ id: 'today', date: '2026-12-01', created: 1 }] });
  assert.ok(todos.get('b').x >= todos.get('a').x + NODE.w + NODE.gapX);
  assert.ok(todos.get('c').x > todos.get('b').x);
});

test('a resized group keeps its size until it is fitted again', async () => {
  const { store } = await freshStore();
  const { group } = await store.createGroup({ date: '2026-12-01', place: { x: 0, y: 0 } });
  assert.equal(group.size, null);
  let { groups } = await store.layout({ groups: { [group.id]: { size: { w: 640.4, h: 320 } } } });
  assert.deepEqual(groups[0].size, { w: 640, h: 320 });
  ({ groups } = await store.layout({ groups: { [group.id]: { size: { w: -1, h: 20 } } } }));
  assert.equal(groups[0].size, null, 'an invalid size means fit to the todos');
  ({ groups } = await store.layout({ groups: { [group.id]: { size: { w: 500, h: 300 } } } }));
  ({ groups } = await store.layout({ groups: { [group.id]: { size: null } } }));
  assert.equal(groups[0].size, null);
});
