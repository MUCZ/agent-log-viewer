import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp as makeTemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launcherScript } from '../terminal.mjs';
import { agentArguments, matchLaunch, normalizeTodo, shellCommand, shellQuote, todoStore } from '../todos.mjs';

const temporary = [];
after(() => Promise.all(temporary.map(path => rm(path, { recursive: true, force: true }))));
async function mkdtemp(prefix) {
  const path = await makeTemp(prefix);
  temporary.push(path);
  return path;
}

async function freshStore(options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'worklog-todos-'));
  const file = join(directory, 'todos.json');
  let time = 1_000_000;
  return { file, directory, store: todoStore({ file, now: () => (time += 1000), ...options }), advance: ms => { time += ms; } };
}

test('todos persist, update and keep their manual order', async () => {
  const { file, store } = await freshStore();
  const first = await store.create({ title: '  Write   the spec  ' });
  const second = await store.create({ title: 'Ship it', project: '/work/app/' });
  assert.equal(first.title, 'Write the spec');
  assert.equal(second.project, '/work/app');
  assert.deepEqual((await store.list()).map(todo => todo.id), [second.id, first.id]);

  const done = await store.update(first.id, { status: 'done', notes: 'Line one\nLine two\n\n' });
  assert.equal(done.status, 'done');
  assert.equal(done.notes, 'Line one\nLine two');
  assert.ok(done.completed > 0);
  assert.equal((await store.update(first.id, { status: 'todo' })).completed, null);

  await store.reorder([first.id]);
  assert.deepEqual((await store.list()).map(todo => todo.id), [first.id, second.id]);

  const reopened = todoStore({ file });
  assert.deepEqual((await reopened.list()).map(todo => todo.title), ['Write the spec', 'Ship it']);
  const saved = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(saved.version, 2);
});

test('priority is optional and limited to P0 to P2', async () => {
  const { store } = await freshStore();
  const todo = await store.create({ title: 'Urgent', priority: 0 });
  assert.equal(todo.priority, 0);
  assert.equal((await store.create({ title: 'Someday' })).priority, null);
  assert.equal((await store.update(todo.id, { priority: 2 })).priority, 2);
  assert.equal((await store.update(todo.id, { priority: null })).priority, null);
  await assert.rejects(store.update(todo.id, { priority: 3 }), { status: 400 });
  await assert.rejects(store.update(todo.id, { priority: '1' }), { status: 400 });
  await assert.rejects(store.create({ title: 'Bad', priority: -1 }), { status: 400 });
  assert.equal(normalizeTodo({ title: 'Old', priority: 7 }).priority, null);
});

test('invalid input is rejected without changing the file', async () => {
  const { store } = await freshStore();
  await assert.rejects(store.create({ title: '   ' }), { status: 400 });
  const todo = await store.create({ title: 'Keep me' });
  await assert.rejects(store.update(todo.id, { title: '' }), { status: 400 });
  await assert.rejects(store.update(todo.id, { status: 'later' }), { status: 400 });
  await assert.rejects(store.update(todo.id, { project: 'relative/path' }), { status: 400 });
  await assert.rejects(store.update('missing', { title: 'x' }), { status: 404 });
  assert.equal((await store.list())[0].title, 'Keep me');
});

test('concurrent writes are serialized', async () => {
  const { store } = await freshStore();
  await Promise.all(Array.from({ length: 12 }, (_, index) => store.create({ title: 'Todo ' + index })));
  assert.equal((await store.list()).length, 12);
});

test('deleted todos can be restored in place with their sessions', async () => {
  const { store } = await freshStore();
  const a = await store.create({ title: 'A' });
  const b = await store.create({ title: 'B' });
  await store.link(a.id, { source: 'claude', id: 'abc' });
  const removed = await store.remove(a.id);
  assert.equal(removed.index, 1);
  await assert.rejects(store.restore(b, 0), { status: 409 });
  const back = await store.restore(removed.todo, removed.index);
  assert.equal(back.id, a.id);
  assert.deepEqual(back.sessions.map(session => session.id), ['abc']);
  assert.deepEqual((await store.list()).map(todo => todo.title), ['B', 'A']);
});

test('links are unique per session and unlink removes only that session', async () => {
  const { store } = await freshStore();
  const todo = await store.create({ title: 'Investigate' });
  await store.link(todo.id, { source: 'codex', id: 'one' });
  await store.link(todo.id, { source: 'codex', id: 'one' });
  await store.link(todo.id, { source: 'pi', id: 'one' });
  await assert.rejects(store.link(todo.id, { source: 'other', id: 'x' }), { status: 400 });
  assert.equal((await store.list())[0].sessions.length, 2);
  const after = await store.unlink(todo.id, { source: 'codex', id: 'one' });
  assert.deepEqual(after.sessions.map(session => session.source), ['pi']);
});

test('an unreadable file is kept aside instead of overwritten', async () => {
  const { file, directory, store } = await freshStore();
  await writeFile(file, '{ not json');
  assert.deepEqual(await store.list(), []);
  await store.create({ title: 'Fresh start' });
  const names = await readdir(directory);
  assert.ok(names.some(name => name.startsWith('todos.json.unreadable-')));
  assert.equal((await store.list()).length, 1);
});

test('malformed stored todos are dropped individually', () => {
  assert.equal(normalizeTodo({ title: '' }), null);
  const todo = normalizeTodo({ id: 'x1', title: 'Ok', status: 'weird', project: '/a/', sessions: [{ source: 'claude', id: 'k' }, { source: 'nope', id: 'z' }, null] });
  assert.equal(todo.status, 'todo');
  assert.equal(todo.project, '/a');
  assert.deepEqual(todo.sessions.map(session => session.id), ['k']);
});

test('launches link by session ID, or for Codex by folder, time and first prompt', async () => {
  const { store, advance } = await freshStore();
  const todo = await store.create({ title: 'Add export' });
  const started = await store.launch(todo.id, { id: 'l1', agent: 'claude', cwd: '/work', prompt: 'Add export', sessionId: 'uuid-1', command: '' });
  assert.equal(started.status, 'doing');
  const other = await store.create({ title: 'Codex work' });
  await store.launch(other.id, { id: 'l2', agent: 'codex', cwd: '/work', prompt: 'Codex work\n\nDetails', sessionId: null, command: '' });
  const at = (await store.list()).find(item => item.id === other.id).launches[0].at;

  const sessions = [
    { source: 'claude', id: 'uuid-1', cwd: '/work', start: 0, firstPrompt: 'anything' },
    { source: 'codex', id: 'early', cwd: '/work', start: at - 10 * 60_000, firstPrompt: 'Codex work' },
    { source: 'codex', id: 'elsewhere', cwd: '/other', start: at + 1000, firstPrompt: 'Codex work' },
    { source: 'codex', id: 'different', cwd: '/work', start: at + 1000, firstPrompt: 'Unrelated' },
    { source: 'codex', id: 'match', cwd: '/work', start: at + 5000, firstPrompt: 'Codex   work  Details' },
  ];
  assert.equal(await store.resolve(sessions), 2);
  const list = await store.list();
  assert.deepEqual(list.find(item => item.id === todo.id).sessions.map(session => [session.id, session.via]), [['uuid-1', 'launch']]);
  assert.deepEqual(list.find(item => item.id === other.id).sessions.map(session => session.id), ['match']);
  assert.ok(list.every(item => !item.launches.length));

  const stale = await store.create({ title: 'Never started' });
  await store.launch(stale.id, { id: 'l3', agent: 'pi', cwd: '/work', prompt: 'x', sessionId: 'never', command: '' });
  assert.equal(await store.resolve([]), 0);
  assert.equal((await store.list()).find(item => item.id === stale.id).launches.length, 1);
  advance(8 * 24 * 3600_000);
  await store.resolve([]);
  assert.equal((await store.list()).find(item => item.id === stale.id).launches.length, 0);
});

test('a Codex launch never claims a session another todo already owns', () => {
  const launch = { agent: 'codex', cwd: '/w', at: 10_000, prompt: 'Fix it', sessionId: null };
  const sessions = [{ source: 'codex', id: 'owned', cwd: '/w', start: 11_000, firstPrompt: 'Fix it' }];
  assert.equal(matchLaunch(launch, sessions, new Set(['codex/owned'])), null);
  assert.equal(matchLaunch(launch, sessions, new Set())?.id, 'owned');
});

test('commands quote every argument for the shell', () => {
  assert.equal(shellQuote('plain-word_1.2'), 'plain-word_1.2');
  assert.equal(shellQuote("it's here"), "'it'\\''s here'");
  const argv = agentArguments({ agent: 'claude', prompt: '-starts with a dash', sessionId: 'id-1' });
  assert.deepEqual(argv, ['claude', '--session-id', 'id-1', ' -starts with a dash']);
  assert.deepEqual(agentArguments({ agent: 'codex', prompt: '@file.ts look' }), ['codex', ' @file.ts look']);
  assert.deepEqual(agentArguments({ agent: 'pi', prompt: 'Go', sessionId: 's' }), ['pi', '--session-id', 's', 'Go']);
  assert.equal(shellCommand('/my dir', ['codex', "don't $(stop)"]), "cd -- '/my dir' && codex 'don'\\''t $(stop)'");
});

test('the launcher script passes a hostile prompt through as one argument and removes itself', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'worklog-cwd-'));
  const holder = await mkdtemp(join(tmpdir(), 'worklog-launch-'));
  const prompt = "line one\nit's \"quoted\" $(touch pwned) `id` \\ end";
  const script = launcherScript(cwd, ['printf', '%s', prompt], '/bin/sh');
  assert.match(script, /^exec \/bin\/sh -lic '/m);
  // Stand in for the interactive login shell: run the inner command without the trailing shell.
  const runnable = script.replace('exec /bin/sh -lic ', 'exec /bin/sh -c ').replace("; exec /bin/sh -l'", "'");
  const path = join(holder, 'launch.sh');
  await writeFile(path, runnable, { mode: 0o700 });
  const output = execFileSync('/bin/sh', [path], { encoding: 'utf8' });
  assert.equal(output, prompt);
  assert.deepEqual(await readdir(cwd), []);
  await assert.rejects(readdir(holder), { code: 'ENOENT' });
});
