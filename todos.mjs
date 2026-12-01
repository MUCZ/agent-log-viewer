import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, normalize } from 'node:path';
import { createsCycle } from './public/todo-model.js';

export const todoStatuses = ['todo', 'doing', 'done'];
// Optional priority: 0 is the most urgent (P0). Null means no priority.
export const priorities = [0, 1, 2];
export const agents = ['claude', 'codex', 'pi'];
const defaultFile = join(homedir(), 'Library/Application Support/Worklog/todos.json');
// Codex has no flag to choose a session ID, so a launch matches by folder, time and first prompt.
const MATCH_BEFORE = 60_000;
const MATCH_AFTER = 30 * 60_000;
const LAUNCH_TTL = 7 * 24 * 3600_000;
const limits = { title: 500, notes: 20_000, prompt: 16_000, path: 1024, sessions: 500, launches: 20, blockers: 50, groups: 300, groupName: 120 };
const idPattern = /^[\w-]{1,64}$/;
const dayPattern = /^\d{4}-\d{2}-\d{2}$/;
const COORDINATE = 1_000_000;

export class TodoError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function field(value, max, label, required = false) {
  if (value == null) value = '';
  if (typeof value !== 'string') throw new TodoError(400, `${label} must be text.`);
  const trimmed = label === 'Notes' || label === 'Prompt' ? value.replace(/\s+$/, '') : value.replace(/\s+/g, ' ').trim();
  if (required && !trimmed) throw new TodoError(400, `${label} cannot be empty.`);
  if (trimmed.length > max) throw new TodoError(400, `${label} is too long.`);
  return trimmed;
}

export function cleanPath(value) {
  if (value == null || value === '') return '';
  if (typeof value !== 'string' || !isAbsolute(value) || value.includes('\0') || value.length > limits.path) {
    throw new TodoError(400, 'Choose an absolute folder path.');
  }
  const path = normalize(value);
  return path.length > 1 ? path.replace(/\/+$/, '') : path;
}

export function cleanPriority(value) {
  if (value == null || value === '') return null;
  if (!priorities.includes(value)) throw new TodoError(400, 'Priority must be P0, P1 or P2.');
  return value;
}

// A canvas position, rounded to whole pixels. Anything else means "not placed yet".
export function cleanPlace(value) {
  if (!value || typeof value !== 'object' || !Number.isFinite(value.x) || !Number.isFinite(value.y)) return null;
  const clamp = number => Math.round(Math.max(-COORDINATE, Math.min(COORDINATE, number)));
  return { x: clamp(value.x), y: clamp(value.y) };
}

// A frame size the person chose. Null lets the frame fit its todos.
export function cleanSize(value) {
  if (!value || typeof value !== 'object' || !Number.isFinite(value.w) || !Number.isFinite(value.h) || value.w <= 0 || value.h <= 0) return null;
  const clamp = number => Math.round(Math.min(COORDINATE, number));
  return { w: clamp(value.w), h: clamp(value.h) };
}

function cleanDay(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !dayPattern.test(value) || Number.isNaN(Date.parse(value + 'T00:00:00Z'))) {
    throw new TodoError(400, 'Dates must look like 2026-12-01.');
  }
  return value;
}

export function normalizeGroup(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object') return null;
  try {
    return {
      id: typeof raw.id === 'string' && idPattern.test(raw.id) ? raw.id : randomUUID(),
      name: field(raw.name, limits.groupName, 'Group name'),
      date: cleanDay(raw.date),
      place: cleanPlace(raw.place),
      size: cleanSize(raw.size),
      created: timestamp(raw.created, now),
    };
  } catch {
    return null;
  }
}

function sessionRef(value) {
  if (!value || !agents.includes(value.source) || typeof value.id !== 'string' || !value.id || value.id.length > 200) {
    throw new TodoError(400, 'Invalid session reference.');
  }
  return { source: value.source, id: value.id };
}

const sameSession = (a, b) => a.source === b.source && a.id === b.id;
const timestamp = (value, fallback) => Number.isFinite(value) && value > 0 ? value : fallback;

// Accepts stored or restored todos, dropping anything malformed instead of failing the whole file.
export function normalizeTodo(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object') return null;
  try {
    const status = todoStatuses.includes(raw.status) ? raw.status : 'todo';
    const created = timestamp(raw.created, now);
    const sessions = [];
    for (const entry of Array.isArray(raw.sessions) ? raw.sessions : []) {
      try {
        const ref = sessionRef(entry);
        if (!sessions.some(other => sameSession(other, ref))) {
          sessions.push({ ...ref, linked: timestamp(entry.linked, created), via: entry.via === 'launch' ? 'launch' : 'manual' });
        }
      } catch { /* Skip one bad reference. */ }
    }
    const launches = (Array.isArray(raw.launches) ? raw.launches : []).filter(launch => launch
      && typeof launch.id === 'string' && agents.includes(launch.agent) && typeof launch.cwd === 'string'
      && Number.isFinite(launch.at) && typeof launch.prompt === 'string')
      .map(({ id, agent, cwd, at, prompt, sessionId, command }) => ({
        id, agent, cwd, at, prompt, sessionId: typeof sessionId === 'string' ? sessionId : null,
        command: typeof command === 'string' ? command : '',
      }));
    const id = typeof raw.id === 'string' && idPattern.test(raw.id) ? raw.id : randomUUID();
    const dependsOn = [...new Set((Array.isArray(raw.dependsOn) ? raw.dependsOn : [])
      .filter(other => typeof other === 'string' && idPattern.test(other) && other !== id))].slice(0, limits.blockers);
    return {
      id,
      title: field(raw.title, limits.title, 'Title', true),
      notes: field(raw.notes, limits.notes, 'Notes'),
      status,
      priority: priorities.includes(raw.priority) ? raw.priority : null,
      project: cleanPath(raw.project),
      created,
      updated: timestamp(raw.updated, created),
      completed: status === 'done' ? timestamp(raw.completed, now) : null,
      sessions: sessions.slice(0, limits.sessions),
      launches: launches.slice(-limits.launches),
      dependsOn,
      group: typeof raw.group === 'string' && idPattern.test(raw.group) ? raw.group : null,
      place: cleanPlace(raw.place),
    };
  } catch {
    return null;
  }
}

export function shellQuote(value) {
  return /^[\w@%+=:,./-]+$/.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`;
}

// The prompt is always the last argument. A leading "-" or "@" would read as an option or a file.
export function agentArguments({ agent, prompt, sessionId }) {
  const message = /^[-@]/.test(prompt) ? ' ' + prompt : prompt;
  if (agent === 'claude') return ['claude', '--session-id', sessionId, message];
  if (agent === 'pi') return ['pi', '--session-id', sessionId, message];
  return ['codex', message];
}

export function shellCommand(cwd, argv) {
  const command = argv.map(shellQuote).join(' ');
  return cwd ? `cd -- ${shellQuote(cwd)} && ${command}` : command;
}

const normalizedPrompt = text => (text ?? '').replace(/\s+/g, ' ').trim().toLocaleLowerCase();

// Finds the session a pending launch started, without claiming one another todo already owns.
export function matchLaunch(launch, summaries, claimed) {
  if (launch.sessionId) {
    return summaries.find(summary => summary.source === launch.agent && summary.id === launch.sessionId) ?? null;
  }
  const opening = normalizedPrompt(launch.prompt).slice(0, 80);
  let best = null;
  for (const summary of summaries) {
    if (summary.source !== launch.agent || summary.cwd !== launch.cwd) continue;
    if (summary.start < launch.at - MATCH_BEFORE || summary.start > launch.at + MATCH_AFTER) continue;
    if (claimed.has(summary.source + '/' + summary.id)) continue;
    const first = normalizedPrompt(summary.firstPrompt);
    if (opening && !first.startsWith(opening.slice(0, Math.min(opening.length, 40)))) continue;
    if (!best || summary.start < best.start) best = summary;
  }
  return best;
}

// Drops references to missing todos and groups, and any edge that would close a loop, so a
// hand-edited or partly restored file still forms a DAG.
export function repairLinks(todos, groups) {
  const ids = new Set(todos.map(todo => todo.id));
  const groupIds = new Set(groups.map(group => group.id));
  const byId = new Map(todos.map(todo => [todo.id, { ...todo, dependsOn: [] }]));
  for (const todo of todos) {
    const kept = [];
    for (const other of todo.dependsOn) {
      if (!ids.has(other) || kept.includes(other) || createsCycle(byId, other, todo.id)) continue;
      kept.push(other);
      byId.get(todo.id).dependsOn = kept;
    }
    todo.dependsOn = kept;
    if (todo.group && !groupIds.has(todo.group)) todo.group = null;
  }
}

export function todoStore({ file = process.env.WORKLOG_TODO_FILE || defaultFile, now = Date.now } = {}) {
  let todos = null;
  let groups = [];
  let loadedMtime = -1;
  let queue = Promise.resolve();

  async function load() {
    const info = await stat(file).catch(error => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (!info) {
      todos ??= [];
      loadedMtime = 0;
      return;
    }
    if (todos && info.mtimeMs === loadedMtime) return;
    let data;
    try {
      data = JSON.parse(await readFile(file, 'utf8'));
    } catch (error) {
      if (error instanceof SyntaxError) {
        // Keep the unreadable file for recovery and start a fresh list beside it.
        const kept = `${file}.unreadable-${now()}`;
        await rename(file, kept);
        console.error(`Worklog todos could not be parsed. The file was kept at ${kept}.`);
        todos = [];
        groups = [];
        loadedMtime = 0;
        return;
      }
      throw error;
    }
    const time = now();
    todos = (Array.isArray(data?.todos) ? data.todos : []).map(todo => normalizeTodo(todo, time)).filter(Boolean);
    groups = (Array.isArray(data?.groups) ? data.groups : []).map(group => normalizeGroup(group, time)).filter(Boolean).slice(0, limits.groups);
    repairLinks(todos, groups);
    loadedMtime = info.mtimeMs;
  }

  async function save() {
    await mkdir(dirname(file), { recursive: true, mode: 0o700 });
    const temp = `${file}.${randomUUID()}.tmp`;
    await writeFile(temp, JSON.stringify({ version: 2, todos, groups }, null, 1) + '\n', { mode: 0o600 });
    if (loadedMtime > 0) await copyFile(file, `${file}.bak`).catch(() => {});
    await rename(temp, file);
    loadedMtime = (await stat(file)).mtimeMs;
  }

  // Serializes reads and writes so concurrent requests never lose an update.
  function exclusive(work) {
    const run = queue.then(async () => {
      await load();
      return work();
    });
    queue = run.catch(() => {});
    return run;
  }

  function find(id) {
    const todo = todos.find(item => item.id === id);
    if (!todo) throw new TodoError(404, 'This todo no longer exists.');
    return todo;
  }

  function findGroup(id) {
    const group = groups.find(item => item.id === id);
    if (!group) throw new TodoError(404, 'This group no longer exists.');
    return group;
  }

  function groupRef(value) {
    if (value == null || value === '') return null;
    if (typeof value !== 'string') throw new TodoError(400, 'Unknown group.');
    return findGroup(value).id;
  }

  function addBlocker(todo, blockerId) {
    if (typeof blockerId !== 'string') throw new TodoError(400, 'Choose a todo that blocks this one.');
    const blocker = find(blockerId);
    if (todo.dependsOn.includes(blocker.id)) return;
    if (todo.dependsOn.length >= limits.blockers) throw new TodoError(400, 'This todo has too many blockers.');
    if (createsCycle(new Map(todos.map(item => [item.id, item])), blocker.id, todo.id)) {
      throw new TodoError(409, blocker.id === todo.id ? 'A todo cannot block itself.' : 'This would make a loop of todos blocking each other.');
    }
    todo.dependsOn.push(blocker.id);
  }

  function setStatus(todo, status, time) {
    if (!todoStatuses.includes(status)) throw new TodoError(400, 'Unknown status.');
    if (todo.status === status) return;
    todo.status = status;
    todo.completed = status === 'done' ? time : null;
  }

  async function change(id, apply) {
    return exclusive(async () => {
      const todo = find(id);
      const time = now();
      const result = apply(todo, time);
      todo.updated = time;
      await save();
      return result ?? structuredClone(todo);
    });
  }

  return {
    file,
    list: () => exclusive(() => structuredClone(todos)),

    create: input => exclusive(async () => {
      const time = now();
      const todo = normalizeTodo({
        title: field(input?.title, limits.title, 'Title', true),
        notes: input?.notes, status: input?.status, priority: cleanPriority(input?.priority), project: cleanPath(input?.project),
        created: time, updated: time, place: input?.place,
      }, time);
      todo.id = randomUUID();
      todo.group = groupRef(input?.group);
      const blockers = Array.isArray(input?.dependsOn) ? input.dependsOn : [];
      if (blockers.length > limits.blockers) throw new TodoError(400, 'This todo has too many blockers.');
      // A new todo has no dependents yet, so its blockers cannot form a loop.
      for (const id of blockers) if (!todo.dependsOn.includes(find(id).id)) todo.dependsOn.push(id);
      todos.unshift(todo);
      await save();
      return structuredClone(todo);
    }),

    // Puts back a deleted todo, for undo, with the edges to todos that depended on it.
    restore: (input, index, dependents = []) => exclusive(async () => {
      const todo = normalizeTodo(input, now());
      if (!todo) throw new TodoError(400, 'This todo cannot be restored.');
      if (todos.some(item => item.id === todo.id)) throw new TodoError(409, 'This todo already exists.');
      const position = Number.isInteger(index) ? Math.max(0, Math.min(index, todos.length)) : 0;
      todos.splice(position, 0, todo);
      for (const id of Array.isArray(dependents) ? dependents : []) {
        const other = todos.find(item => item.id === id);
        if (other && !other.dependsOn.includes(todo.id) && other.dependsOn.length < limits.blockers) other.dependsOn.push(todo.id);
      }
      repairLinks(todos, groups);
      await save();
      return structuredClone(todo);
    }),

    update: (id, patch) => change(id, (todo, time) => {
      if (!patch || typeof patch !== 'object') throw new TodoError(400, 'Expected changes to save.');
      if ('title' in patch) todo.title = field(patch.title, limits.title, 'Title', true);
      if ('notes' in patch) todo.notes = field(patch.notes, limits.notes, 'Notes');
      if ('project' in patch) todo.project = cleanPath(patch.project);
      if ('priority' in patch) todo.priority = cleanPriority(patch.priority);
      if ('status' in patch) setStatus(todo, patch.status, time);
      if ('group' in patch) {
        const group = groupRef(patch.group);
        // Outside the map a new group has no spot for the todo yet, so the map places it there.
        if (group !== todo.group) todo.place = null;
        todo.group = group;
      }
    }),

    remove: id => exclusive(async () => {
      const index = todos.findIndex(item => item.id === id);
      if (index < 0) throw new TodoError(404, 'This todo no longer exists.');
      const [todo] = todos.splice(index, 1);
      const dependents = [];
      for (const other of todos) {
        if (!other.dependsOn.includes(id)) continue;
        other.dependsOn = other.dependsOn.filter(blocker => blocker !== id);
        dependents.push(other.id);
      }
      await save();
      return { todo, index, dependents };
    }),

    addBlocker: (id, blockerId) => change(id, todo => addBlocker(todo, blockerId)),

    removeBlocker: (id, blockerId) => change(id, todo => {
      todo.dependsOn = todo.dependsOn.filter(other => other !== blockerId);
    }),

    groups: () => exclusive(() => structuredClone(groups)),

    // Saves positions and group membership from the map in one write. Todos or groups deleted
    // elsewhere in the meantime are skipped.
    layout: input => exclusive(async () => {
      const todoChanges = input?.todos && typeof input.todos === 'object' ? Object.entries(input.todos) : [];
      const groupChanges = input?.groups && typeof input.groups === 'object' ? Object.entries(input.groups) : [];
      const time = now();
      for (const [id, change] of todoChanges) {
        const todo = todos.find(item => item.id === id);
        if (!todo || !change || typeof change !== 'object') continue;
        if ('place' in change) todo.place = cleanPlace(change.place);
        if ('group' in change) {
          const group = change.group == null ? null : groups.find(item => item.id === change.group)?.id;
          if (group === undefined) continue;
          if (group !== todo.group) todo.updated = time;
          todo.group = group;
        }
      }
      for (const [id, change] of groupChanges) {
        const group = groups.find(item => item.id === id);
        if (!group || !change || typeof change !== 'object') continue;
        if ('place' in change) group.place = cleanPlace(change.place);
        if ('size' in change) group.size = cleanSize(change.size);
      }
      await save();
      return { todos: structuredClone(todos), groups: structuredClone(groups) };
    }),

    createGroup: input => exclusive(async () => {
      if (groups.length >= limits.groups) throw new TodoError(400, 'There are too many groups. Delete some first.');
      const restoring = input?.restore;
      const time = now();
      const group = normalizeGroup(restoring ?? { name: input?.name, date: input?.date, place: input?.place, created: time }, time);
      if (!group) throw new TodoError(400, 'This group cannot be saved.');
      if (!restoring) group.id = randomUUID();
      else if (groups.some(item => item.id === group.id)) throw new TodoError(409, 'This group already exists.');
      groups.push(group);
      for (const id of Array.isArray(input?.members) ? input.members : []) {
        const todo = todos.find(item => item.id === id);
        if (todo) todo.group = group.id;
      }
      await save();
      return { group: structuredClone(group), todos: structuredClone(todos) };
    }),

    updateGroup: (id, patch) => exclusive(async () => {
      const group = findGroup(id);
      if (!patch || typeof patch !== 'object') throw new TodoError(400, 'Expected changes to save.');
      if ('name' in patch) group.name = field(patch.name, limits.groupName, 'Group name');
      if ('date' in patch) group.date = cleanDay(patch.date);
      if ('place' in patch) group.place = cleanPlace(patch.place);
      await save();
      return structuredClone(group);
    }),

    // Deleting a group keeps its todos. The result has what undo needs to put it back.
    removeGroup: id => exclusive(async () => {
      const group = findGroup(id);
      groups = groups.filter(item => item !== group);
      const members = [];
      for (const todo of todos) {
        if (todo.group !== id) continue;
        todo.group = null;
        members.push(todo.id);
      }
      await save();
      return { group, members };
    }),

    reorder: ids => exclusive(async () => {
      if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string')) throw new TodoError(400, 'Expected a list of todo IDs.');
      const position = new Map(ids.map((id, index) => [id, index]));
      const rank = todo => position.get(todo.id) ?? Infinity;
      // Todos the request did not mention keep their relative order after the listed ones.
      todos = todos.map((todo, index) => ({ todo, index }))
        .sort((a, b) => rank(a.todo) - rank(b.todo) || a.index - b.index).map(item => item.todo);
      await save();
      return todos.map(todo => todo.id);
    }),

    link: (id, ref) => change(id, (todo, time) => {
      const session = sessionRef(ref);
      if (todo.sessions.some(other => sameSession(other, session))) return;
      if (todo.sessions.length >= limits.sessions) throw new TodoError(400, 'This todo has too many sessions.');
      todo.sessions.push({ ...session, linked: time, via: 'manual' });
    }),

    unlink: (id, ref) => change(id, todo => {
      const session = sessionRef(ref);
      todo.sessions = todo.sessions.filter(other => !sameSession(other, session));
    }),

    launch: (id, launch) => change(id, (todo, time) => {
      if (todo.status === 'todo') setStatus(todo, 'doing', time);
      todo.launches = [...todo.launches, { ...launch, at: time }].slice(-limits.launches);
    }),

    dismissLaunch: (id, launchId) => change(id, todo => {
      todo.launches = todo.launches.filter(launch => launch.id !== launchId);
    }),

    // Links sessions that pending launches started. Returns how many were linked.
    resolve: summaries => exclusive(async () => {
      const time = now();
      const claimed = new Set(todos.flatMap(todo => todo.sessions.map(session => session.source + '/' + session.id)));
      let linked = 0;
      let changed = false;
      for (const todo of todos) {
        if (!todo.launches.length) continue;
        const pending = [];
        for (const launch of todo.launches) {
          const match = matchLaunch(launch, summaries, claimed);
          if (match) {
            const ref = { source: match.source, id: match.id };
            if (!todo.sessions.some(other => sameSession(other, ref))) {
              todo.sessions.push({ ...ref, linked: time, via: 'launch' });
              claimed.add(ref.source + '/' + ref.id);
              linked++;
            }
            changed = true;
          } else if (time - launch.at > LAUNCH_TTL) {
            changed = true;
          } else {
            pending.push(launch);
          }
        }
        todo.launches = pending;
      }
      if (changed) await save();
      return linked;
    }),
  };
}

export const todoLimits = limits;
