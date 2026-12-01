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
  const counts = { open: 0, doing: 0, done: 0, ready: 0, blocked: 0, projects: new Map(), groups: new Map() };
  const byId = new Map(todos.map(todo => [todo.id, todo]));
  for (const todo of todos) {
    if (todo.status === 'done') counts.done++;
    else counts.open++;
    if (todo.status === 'doing') counts.doing++;
    if (todo.status !== 'done') {
      if ((todo.dependsOn ?? []).some(id => byId.has(id) && byId.get(id).status !== 'done')) counts.blocked++;
      else if (todo.status === 'todo') counts.ready++;
    }
    const project = counts.projects.get(todo.project) ?? { open: 0, total: 0 };
    project.total++;
    if (todo.status !== 'done') project.open++;
    counts.projects.set(todo.project, project);
    if (todo.group) {
      const group = counts.groups.get(todo.group) ?? { open: 0, done: 0, total: 0 };
      group.total++;
      if (todo.status === 'done') group.done++;
      else group.open++;
      counts.groups.set(todo.group, group);
    }
  }
  return counts;
}

export function inList(todo, list) {
  if (list.kind === 'open') return todo.status !== 'done';
  if (list.kind === 'doing') return todo.status === 'doing';
  if (list.kind === 'done') return todo.status === 'done';
  if (list.kind === 'group') return todo.group === list.group;
  if (list.kind === 'map') return todo.status !== 'done';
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

// ── Dependencies ────────────────────────────────────────────
// An edge from A to B means A blocks B: B lists A in `dependsOn`.

// True when adding blocker → dependent would close a loop, including a self-edge. It walks the
// blocker's own blockers looking for the dependent.
export function createsCycle(byId, blockerId, dependentId) {
  if (blockerId === dependentId) return true;
  const seen = new Set();
  const stack = [blockerId];
  while (stack.length) {
    const id = stack.pop();
    if (id === dependentId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const next of byId.get(id)?.dependsOn ?? []) stack.push(next);
  }
  return false;
}

export const byIdOf = todos => new Map(todos.map(todo => [todo.id, todo]));

export function openBlockers(todo, byId) {
  return (todo.dependsOn ?? []).map(id => byId.get(id)).filter(other => other && other.status !== 'done');
}

export const isBlocked = (todo, byId) => todo.status !== 'done' && openBlockers(todo, byId).length > 0;

export function dependentsOf(id, todos) {
  return todos.filter(todo => todo.dependsOn?.includes(id));
}

// Open todos that `id` was the last unfinished blocker of, for the "ready to start" notice.
export function unblockedBy(id, todos) {
  const byId = byIdOf(todos);
  return dependentsOf(id, todos).filter(todo => todo.status !== 'done'
    && openBlockers(todo, byId).every(other => other.id === id));
}

// ── Groups ──────────────────────────────────────────────────
export function shiftDay(day, delta) {
  const date = new Date(day + 'T12:00:00Z');
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

const weekdayDate = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const longDate = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
export const dayName = day => weekdayDate.format(new Date(day + 'T12:00:00Z'));
export const longDayName = day => longDate.format(new Date(day + 'T12:00:00Z'));

export function relativeDay(day, today) {
  if (!day) return '';
  if (today && day === today) return 'Today';
  if (today && day === shiftDay(today, 1)) return 'Tomorrow';
  if (today && day === shiftDay(today, -1)) return 'Yesterday';
  return dayName(day);
}

// A dated group without a name takes its label from the date, so "Today" reads "Yesterday" a day later.
export const groupLabel = (group, today) => group.name || relativeDay(group.date, today) || 'Untitled group';
export const isPastGroup = (group, today) => Boolean(group.date && today && group.date < today);

// Dated groups first, in date order, then undated groups in the order they were made.
export function sortGroups(groups) {
  return [...groups].sort((a, b) => (a.date ? 0 : 1) - (b.date ? 0 : 1)
    || (a.date ?? '').localeCompare(b.date ?? '') || a.created - b.created);
}

// The unnamed group for a day, which "Today" and "Tomorrow" reuse instead of making duplicates.
export const dayGroup = (groups, day) => groups.find(group => group.date === day && !group.name) ?? null;

// ── Map layout ──────────────────────────────────────────────
export const NODE = { w: 232, h: 74, gapX: 84, gapY: 18 };
export const FRAME = { pad: 16, head: 46, minW: 264, minH: 132, gap: 64 };

const rectsTouch = (a, b, margin) => a.x < b.x + b.w + margin && a.x + a.w + margin > b.x
  && a.y < b.y + b.h + margin && a.y + a.h + margin > b.y;

// Layered layout of one block. A todo's column is the length of the longest chain of blockers
// before it inside the block. Rows start in the given order and a few barycenter sweeps reduce crossings.
export function layoutBlock(ids, byId, size = () => NODE) {
  const inside = new Set(ids);
  const before = new Map(ids.map(id => [id, (byId.get(id)?.dependsOn ?? []).filter(other => inside.has(other))]));
  const after = new Map(ids.map(id => [id, []]));
  for (const id of ids) for (const other of before.get(id)) after.get(other).push(id);
  const rank = new Map();
  const visiting = new Set();
  const rankOf = id => {
    if (rank.has(id)) return rank.get(id);
    if (visiting.has(id)) return 0;
    visiting.add(id);
    const value = Math.max(-1, ...before.get(id).map(rankOf)) + 1;
    visiting.delete(id);
    rank.set(id, value);
    return value;
  };
  ids.forEach(rankOf);
  const columns = [];
  for (const id of ids) (columns[rank.get(id)] ??= []).push(id);
  const index = new Map();
  columns.forEach(column => column.forEach((id, at) => index.set(id, at)));
  const centre = (id, neighbours) => {
    const list = neighbours.get(id);
    return list.length ? list.reduce((sum, other) => sum + index.get(other), 0) / list.length : null;
  };
  for (let pass = 0; pass < 4; pass++) {
    const down = pass % 2 === 0;
    for (const column of down ? columns.slice(1) : columns.slice(0, -1).reverse()) {
      const keyed = column.map((id, at) => ({ id, at, key: centre(id, down ? before : after) ?? at }));
      keyed.sort((a, b) => a.key - b.key || a.at - b.at);
      keyed.forEach((item, at) => {
        column[at] = item.id;
        index.set(item.id, at);
      });
    }
  }
  const heights = columns.map(column => column.reduce((sum, id) => sum + size(id).h, 0) + NODE.gapY * (column.length - 1));
  const height = Math.max(0, ...heights);
  const positions = new Map();
  columns.forEach((column, at) => {
    let y = Math.round((height - heights[at]) / 2);
    for (const id of column) {
      positions.set(id, { x: at * (NODE.w + NODE.gapX), y });
      y += size(id).h + NODE.gapY;
    }
  });
  return { positions, w: columns.length * (NODE.w + NODE.gapX) - NODE.gapX, h: height };
}

// Weakly connected sets of `ids`, each in the given order, largest first.
function connected(ids, byId) {
  const inside = new Set(ids);
  const links = new Map(ids.map(id => [id, []]));
  for (const id of ids) {
    for (const other of byId.get(id)?.dependsOn ?? []) {
      if (!inside.has(other)) continue;
      links.get(id).push(other);
      links.get(other).push(id);
    }
  }
  const order = new Map(ids.map((id, at) => [id, at]));
  const seen = new Set();
  const sets = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    const set = [];
    const stack = [id];
    seen.add(id);
    while (stack.length) {
      const next = stack.pop();
      set.push(next);
      for (const other of links.get(next)) if (!seen.has(other)) stack.push(other), seen.add(other);
    }
    sets.push(set.sort((a, b) => order.get(a) - order.get(b)));
  }
  return sets.sort((a, b) => b.length - a.length || order.get(a[0]) - order.get(b[0]));
}

// Positions for `ids` and frame origins for `groups`, starting at 0,0. Groups go along the top in
// date order. Connected ungrouped work goes below them, largest first, and loose todos are packed last.
export function tidyLayout({ ids, byId, groups = [], size = () => NODE }) {
  const known = new Set(groups.map(group => group.id));
  const members = new Map(groups.map(group => [group.id, []]));
  const loose = [];
  for (const id of ids) {
    const group = byId.get(id)?.group;
    if (group && known.has(group)) members.get(group).push(id);
    else loose.push(id);
  }
  const todos = new Map();
  const frames = new Map();
  let x = 0;
  let rowHeight = 0;
  for (const group of sortGroups(groups)) {
    const block = layoutBlock(members.get(group.id), byId, size);
    const w = Math.max(FRAME.minW, block.w + FRAME.pad * 2);
    const h = Math.max(FRAME.minH, block.h + FRAME.head + FRAME.pad);
    frames.set(group.id, { x, y: 0 });
    for (const [id, at] of block.positions) todos.set(id, { x: x + FRAME.pad + at.x, y: FRAME.head + at.y });
    x += w + FRAME.gap;
    rowHeight = Math.max(rowHeight, h);
  }
  const width = Math.max(x - FRAME.gap, 1280);
  let cx = 0;
  let cy = rowHeight ? rowHeight + 72 : 0;
  let shelf = 0;
  let single = false;
  for (const set of connected(loose, byId)) {
    const block = layoutBlock(set, byId, size);
    // Work waiting on grouped todos starts to the right of them, so edges keep pointing right.
    let after = 0;
    for (const [id, at] of block.positions) {
      for (const other of byId.get(id)?.dependsOn ?? []) {
        const blocker = todos.get(other);
        if (blocker) after = Math.max(after, blocker.x + size(other).w + NODE.gapX - at.x);
      }
    }
    // Loose todos start a shelf of their own under the connected work.
    const startSingles = set.length === 1 && !single && cx > 0;
    if (set.length === 1) single = true;
    if (startSingles || (cx > 0 && Math.max(cx, after) + block.w > Math.max(width, after + block.w))) {
      cx = 0;
      cy += shelf + 56;
      shelf = 0;
    }
    cx = Math.max(cx, after);
    for (const [id, at] of block.positions) todos.set(id, { x: cx + at.x, y: cy + at.y });
    cx += block.w + (set.length > 1 ? NODE.gapX : 24);
    shelf = Math.max(shelf, block.h);
  }
  return { todos, groups: frames };
}

// Places todos that have no position yet without moving anything already placed: beside their
// blockers or dependents, inside their group, or in a row under the existing content.
export function placeTodos(ids, byId, placed, frames = new Map()) {
  const rects = [...placed.values()];
  const all = new Map(placed);
  const result = new Map();
  const dependents = new Map();
  for (const todo of byId.values()) for (const other of todo.dependsOn ?? []) {
    if (!dependents.has(other)) dependents.set(other, []);
    dependents.get(other).push(todo.id);
  }
  const free = rect => {
    for (let tries = 0; tries < 400 && rects.some(other => rectsTouch(rect, other, 14)); tries++) rect.y += 24;
    return rect;
  };
  let looseRow = null;
  for (const id of ids) {
    const todo = byId.get(id);
    const blockers = (todo.dependsOn ?? []).map(other => all.get(other)).filter(Boolean);
    const after = (dependents.get(id) ?? []).map(other => all.get(other)).filter(Boolean);
    const groupMembers = todo.group ? [...all].filter(([other]) => other !== id && byId.get(other)?.group === todo.group).map(([, rect]) => rect) : [];
    const frame = todo.group ? frames.get(todo.group) : null;
    let rect;
    if (groupMembers.length) {
      const lowest = groupMembers.reduce((a, b) => (b.y + b.h > a.y + a.h ? b : a));
      rect = free({ x: lowest.x, y: lowest.y + lowest.h + NODE.gapY, w: NODE.w, h: NODE.h });
    } else if (frame) {
      rect = free({ x: frame.x + FRAME.pad, y: frame.y + FRAME.head, w: NODE.w, h: NODE.h });
    } else if (blockers.length) {
      const right = blockers.reduce((a, b) => (b.x + b.w > a.x + a.w ? b : a));
      rect = free({ x: right.x + right.w + NODE.gapX, y: right.y, w: NODE.w, h: NODE.h });
    } else if (after.length) {
      const left = after.reduce((a, b) => (b.x < a.x ? b : a));
      rect = free({ x: left.x - NODE.w - NODE.gapX, y: left.y, w: NODE.w, h: NODE.h });
    } else {
      if (!looseRow) {
        const bottom = rects.length ? Math.max(...rects.map(other => other.y + other.h)) + 56 : 0;
        const left = rects.length ? Math.min(...rects.map(other => other.x)) : 0;
        looseRow = { left, x: left, y: bottom };
      }
      if (looseRow.x - looseRow.left > 1280) {
        looseRow.x = looseRow.left;
        looseRow.y += NODE.h + 32;
      }
      rect = free({ x: looseRow.x, y: looseRow.y, w: NODE.w, h: NODE.h });
      looseRow.x += NODE.w + 24;
    }
    rects.push(rect);
    all.set(id, rect);
    result.set(id, { x: Math.round(rect.x), y: Math.round(rect.y) });
  }
  return result;
}
