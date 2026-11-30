// Pure helpers for the By todo view. The server owns the stored order and fields.

export const statusLabels = { doing: 'In progress', todo: 'To do', done: 'Done' };
export const sessionKey = (source, id) => `${source ?? 'codex'}/${id}`;
export const priorities = [0, 1, 2];
// P0 sorts first and todos without a priority sort last.
export const priorityRank = todo => todo.priority ?? priorities.length;

// "P1 Fix login" or "Fix login p1" sets the priority and keeps the rest as the title.
export function parseQuickAdd(text) {
  const value = text.replace(/\s+/g, ' ').trim();
  const leading = value.match(/^p([0-2])\s+(.+)$/i);
  const trailing = value.match(/^(.+?)\s+p([0-2])$/i);
  if (leading) return { title: leading[2], priority: Number(leading[1]) };
  if (trailing) return { title: trailing[1], priority: Number(trailing[2]) };
  return { title: value, priority: null };
}

export function indexSlices(entries) {
  const sessions = new Map();
  for (const entry of entries) {
    const key = sessionKey(entry.source, entry.id);
    if (!sessions.has(key)) sessions.set(key, []);
    sessions.get(key).push(entry);
  }
  return sessions;
}

export function matchesTodo(todo, query) {
  if (!query) return true;
  return [todo.title, todo.notes, todo.project].some(value => value?.toLocaleLowerCase().includes(query));
}

export function todoCounts(todos) {
  const counts = { open: 0, doing: 0, done: 0, projects: new Map() };
  for (const todo of todos) {
    if (todo.status === 'done') counts.done++;
    else counts.open++;
    if (todo.status === 'doing') counts.doing++;
    const project = counts.projects.get(todo.project) ?? { open: 0, total: 0 };
    project.total++;
    if (todo.status !== 'done') project.open++;
    counts.projects.set(todo.project, project);
  }
  return counts;
}

export function inList(todo, list) {
  if (list.kind === 'open') return todo.status !== 'done';
  if (list.kind === 'doing') return todo.status === 'doing';
  if (list.kind === 'done') return todo.status === 'done';
  return todo.project === list.project;
}

// Sections in reading order. Open work sorts by priority and then by the manual order; done work
// lists the most recently finished first.
export function groupTodos(todos) {
  const groups = ['doing', 'todo', 'done'].map(status => ({ status, todos: todos.filter(todo => todo.status === status) }));
  for (const group of groups.slice(0, 2)) group.todos.sort((a, b) => priorityRank(a) - priorityRank(b));
  groups[2].todos.sort((a, b) => (b.completed ?? 0) - (a.completed ?? 0));
  return groups.filter(group => group.todos.length);
}

export function defaultPrompt(todo) {
  return [todo.title, todo.notes].map(part => part?.trim()).filter(Boolean).join('\n\n');
}

// Moves `id` to `target` within the group's sequence and returns the full order of all todos.
export function moveWithin(order, group, id, target) {
  const rest = group.filter(other => other !== id);
  const clamped = Math.max(0, Math.min(target, rest.length));
  const without = order.filter(other => other !== id);
  if (!rest.length) return order;
  const anchor = clamped < rest.length ? without.indexOf(rest[clamped]) : without.indexOf(rest.at(-1)) + 1;
  without.splice(anchor, 0, id);
  return without;
}

const stopWords = new Set(['the', 'and', 'for', 'with', 'from', 'into', 'that', 'this', 'add', 'fix', 'make', 'use', 'new', 'todo']);
export function keywords(text) {
  const words = (text ?? '').toLocaleLowerCase().match(/[\p{L}\p{N}_-]{3,}|\p{Script=Han}{2,}/gu) ?? [];
  return [...new Set(words.filter(word => !stopWords.has(word)))].slice(0, 12);
}

const within = (cwd, folder) => Boolean(folder) && (cwd === folder || cwd?.startsWith(folder.endsWith('/') ? folder : folder + '/'));

// Ranks unlinked sessions that probably belong to this todo. A shared folder alone is not enough:
// the session also needs words from the title or activity since the todo was written.
export function suggestSessions(todo, sessions, linked, limit = 6) {
  const words = keywords(todo.title);
  const since = todo.created - 24 * 3600_000;
  const scored = [];
  for (const session of sessions) {
    if (linked.has(sessionKey(session.source, session.id))) continue;
    const folder = within(session.cwd, todo.project) ? (session.cwd === todo.project ? 3 : 2) : 0;
    const haystack = [session.title, session.preview, ...(session.promptTexts ?? []).slice(0, 3)].join(' ').toLocaleLowerCase();
    const shared = Math.min(3, words.filter(word => haystack.includes(word)).length);
    const recent = session.end >= since ? 1 : 0;
    const score = folder + shared + recent;
    if ((folder && (shared || recent)) || shared >= 2) scored.push({ session, score });
  }
  return scored.sort((a, b) => b.score - a.score || b.session.end - a.session.end).slice(0, limit).map(item => item.session);
}
