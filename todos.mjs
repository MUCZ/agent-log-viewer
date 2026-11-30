import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, normalize } from 'node:path';

export const todoStatuses = ['todo', 'doing', 'done'];
// Optional priority: 0 is the most urgent (P0). Null means no priority.
export const priorities = [0, 1, 2];
export const agents = ['claude', 'codex', 'pi'];
const defaultFile = join(homedir(), 'Library/Application Support/Worklog/todos.json');
// Codex has no flag to choose a session ID, so a launch matches by folder, time and first prompt.
const MATCH_BEFORE = 60_000;
const MATCH_AFTER = 30 * 60_000;
const LAUNCH_TTL = 7 * 24 * 3600_000;
const limits = { title: 500, notes: 20_000, prompt: 16_000, path: 1024, sessions: 500, launches: 20 };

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
    return {
      id: typeof raw.id === 'string' && /^[\w-]{1,64}$/.test(raw.id) ? raw.id : randomUUID(),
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

export function todoStore({ file = process.env.WORKLOG_TODO_FILE || defaultFile, now = Date.now } = {}) {
  let todos = null;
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
        loadedMtime = 0;
        return;
      }
      throw error;
    }
    const time = now();
    todos = (Array.isArray(data?.todos) ? data.todos : []).map(todo => normalizeTodo(todo, time)).filter(Boolean);
    loadedMtime = info.mtimeMs;
  }

  async function save() {
    await mkdir(dirname(file), { recursive: true, mode: 0o700 });
    const temp = `${file}.${randomUUID()}.tmp`;
    await writeFile(temp, JSON.stringify({ version: 1, todos }, null, 1) + '\n', { mode: 0o600 });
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
        created: time, updated: time,
      }, time);
      todo.id = randomUUID();
      todos.unshift(todo);
      await save();
      return structuredClone(todo);
    }),

    // Puts back a deleted todo, for undo.
    restore: (input, index) => exclusive(async () => {
      const todo = normalizeTodo(input, now());
      if (!todo) throw new TodoError(400, 'This todo cannot be restored.');
      if (todos.some(item => item.id === todo.id)) throw new TodoError(409, 'This todo already exists.');
      const position = Number.isInteger(index) ? Math.max(0, Math.min(index, todos.length)) : 0;
      todos.splice(position, 0, todo);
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
    }),

    remove: id => exclusive(async () => {
      const index = todos.findIndex(item => item.id === id);
      if (index < 0) throw new TodoError(404, 'This todo no longer exists.');
      const [todo] = todos.splice(index, 1);
      await save();
      return { todo, index };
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
