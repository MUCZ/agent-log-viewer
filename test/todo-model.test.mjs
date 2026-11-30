import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultPrompt, groupTodos, inList, keywords, moveWithin, parseQuickAdd, suggestSessions, todoCounts } from '../public/todo-model.js';

const todo = (id, status, extra = {}) => ({ id, status, title: id, notes: '', project: '', completed: null, created: 0, sessions: [], ...extra });

test('groups put work in progress first and recent completions first', () => {
  const groups = groupTodos([todo('a', 'todo'), todo('b', 'done', { completed: 1 }), todo('c', 'doing'), todo('d', 'done', { completed: 5 })]);
  assert.deepEqual(groups.map(group => [group.status, group.todos.map(item => item.id)]), [['doing', ['c']], ['todo', ['a']], ['done', ['d', 'b']]]);
});

test('open groups sort by priority and keep the manual order within one priority', () => {
  const groups = groupTodos([todo('a', 'todo'), todo('b', 'todo', { priority: 2 }), todo('c', 'todo', { priority: 0 }),
    todo('d', 'todo', { priority: 2 }), todo('e', 'done', { priority: 0, completed: 1 }), todo('f', 'done', { completed: 2 })]);
  assert.deepEqual(groups.map(group => group.todos.map(item => item.id).join('')), ['cbda', 'fe']);
});

test('quick add reads a leading or trailing priority', () => {
  assert.deepEqual(parseQuickAdd('P0 Fix   the login'), { title: 'Fix the login', priority: 0 });
  assert.deepEqual(parseQuickAdd('Fix the login p2'), { title: 'Fix the login', priority: 2 });
  assert.deepEqual(parseQuickAdd('Upgrade to P2 chips'), { title: 'Upgrade to P2 chips', priority: null });
  assert.deepEqual(parseQuickAdd('P3 later'), { title: 'P3 later', priority: null });
  assert.deepEqual(parseQuickAdd('P1'), { title: 'P1', priority: null });
});

test('lists and counts by status and project', () => {
  const items = [todo('a', 'todo', { project: '/p' }), todo('b', 'doing', { project: '/p' }), todo('c', 'done'), todo('d', 'todo')];
  assert.deepEqual(items.filter(item => inList(item, { kind: 'open' })).map(item => item.id), ['a', 'b', 'd']);
  assert.deepEqual(items.filter(item => inList(item, { kind: 'project', project: '/p' })).map(item => item.id), ['a', 'b']);
  const counts = todoCounts(items);
  assert.equal(counts.open, 3);
  assert.equal(counts.doing, 1);
  assert.equal(counts.done, 1);
  assert.deepEqual(counts.projects.get('/p'), { open: 2, total: 2 });
  assert.deepEqual(counts.projects.get(''), { open: 1, total: 2 });
});

test('moving within a group keeps other todos in place', () => {
  const order = ['a', 'x', 'b', 'c', 'y'];
  assert.deepEqual(moveWithin(order, ['a', 'b', 'c'], 'c', 0), ['c', 'a', 'x', 'b', 'y']);
  assert.deepEqual(moveWithin(order, ['a', 'b', 'c'], 'a', 2), ['x', 'b', 'c', 'a', 'y']);
  assert.deepEqual(moveWithin(order, ['a', 'b', 'c'], 'b', 1), order);
});

test('suggestions favour the same folder and shared words', () => {
  const target = todo('t', 'todo', { title: 'Fix calendar overflow', project: '/w/app', created: 10 * 86_400_000 });
  const sessions = [
    { source: 'claude', id: '1', cwd: '/w/app', title: 'Calendar overflow on small screens', end: 10 * 86_400_000 },
    { source: 'codex', id: '2', cwd: '/w/app', title: 'Unrelated', end: 1 },
    { source: 'codex', id: '3', cwd: '/elsewhere', title: 'calendar', end: 10 * 86_400_000 },
    { source: 'pi', id: '4', cwd: '/w/app/sub', title: 'Overflow in calendar grid', end: 10 * 86_400_000 },
  ];
  const ids = suggestSessions(target, sessions, new Set(['claude/9'])).map(session => session.id);
  assert.deepEqual(ids, ['1', '4']);
  assert.deepEqual(suggestSessions(target, sessions, new Set(['claude/1', 'pi/4', 'codex/2'])).map(s => s.id), []);
  assert.deepEqual(keywords('Add the 日报 export for PR-715'), ['日报', 'export', 'pr-715']);
});

test('the default prompt joins title and notes', () => {
  assert.equal(defaultPrompt({ title: 'Do it', notes: '  Details\n' }), 'Do it\n\nDetails');
  assert.equal(defaultPrompt({ title: 'Do it', notes: '' }), 'Do it');
});
