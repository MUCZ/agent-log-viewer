import {
  byIdOf, createsCycle, dayGroup, dayName, defaultPrompt, dependentsOf, groupLabel, groupTodos, indexSlices, inList, isPastGroup,
  longDayName, matchesTodo, moveWithin, openBlockers, parseQuickAdd, priorities, priorityRank, sessionKey, shiftDay, sortGroups,
  statusLabels, suggestSessions, todoCounts, unblockedBy,
} from './todo-model.js';
import { createTodoMap } from './todo-map.js';

const agentOrder = ['claude', 'codex', 'pi'];
const listNames = { open: 'Open', doing: 'In progress', done: 'Done', map: 'Map' };

function stored(key, fallback, valid) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return valid(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

function store(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
}

export function createTodoView(ctx) {
  const { el, icon, button, count, number, compact, duration } = ctx;
  let todos = [];
  let groups = [];
  let loaded = false;
  let loadError = '';
  let ghostty = false;
  let home = '';
  let list = stored('worklog-todo-list', { kind: 'open' }, value =>
    value && (['open', 'doing', 'done', 'map'].includes(value.kind) || (value.kind === 'project' && typeof value.project === 'string')
      || (value.kind === 'group' && typeof value.group === 'string')));
  const isMap = () => list.kind === 'map';
  let selectedId = null;
  let showDone = false;
  let composerFor = null;
  const composer = { agent: stored('worklog-todo-agent', 'claude', value => agentOrder.includes(value)), cwd: '', prompt: '' };
  // Todos whose status changed while this list was open stay visible until the list changes.
  const lingering = new Set();
  const drafts = new Map();
  const saveTimers = new Map();
  const serverCopy = new Map();
  let pollTimer = null;
  let indexSource;
  let index = new Map();
  const combined = new Map();
  let folderSource;
  let folders = [];
  let headingBox;
  let listBox;
  let detailBox;
  let saveLabel;
  let dragId = null;
  let focusState = null;
  let pendingRoute = null;
  const quickAdd = buildQuickAdd();
  const toasts = el('div', 'toast-region');
  toasts.setAttribute('role', 'status');
  toasts.setAttribute('aria-live', 'polite');
  document.body.append(toasts);

  // ── Server ────────────────────────────────────────────────
  async function api(path, { method = 'GET', body, keepalive } = {}) {
    const response = await fetch('/api/todos' + path, {
      method, keepalive,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Worklog could not save this change.');
    return data;
  }

  function withDraft(todo) {
    serverCopy.set(todo.id, structuredClone(todo));
    const draft = drafts.get(todo.id);
    return draft ? { ...todo, ...draft } : todo;
  }

  function upsert(todo) {
    const next = withDraft(todo);
    const position = todos.findIndex(item => item.id === todo.id);
    if (position < 0) todos.unshift(next);
    else todos[position] = next;
    return next;
  }

  async function load() {
    try {
      const data = await api('');
      ghostty = Boolean(data.ghostty);
      home = data.home ?? '';
      const known = new Set(todos.flatMap(todo => todo.sessions.map(ref => sessionKey(ref.source, ref.id))));
      const before = JSON.stringify([todos, groups]);
      serverCopy.clear();
      todos = data.todos.map(withDraft);
      groups = data.groups ?? [];
      loaded = true;
      loadError = '';
      if (pendingRoute) {
        applyRoute(pendingRoute);
        pendingRoute = null;
      }
      schedulePoll();
      const fresh = todos.some(todo => todo.sessions.some(ref => !known.has(sessionKey(ref.source, ref.id))));
      return { changed: before !== JSON.stringify([todos, groups]), fresh };
    } catch (error) {
      if (!loaded) loadError = error.message;
      return { changed: false, fresh: false };
    }
  }

  // While a launch waits for its session, check more often than the page refresh does.
  function schedulePoll() {
    clearTimeout(pollTimer);
    pollTimer = null;
    if (!todos.some(todo => todo.launches.length)) return;
    pollTimer = setTimeout(async () => {
      if (document.hidden) return schedulePoll();
      const before = new Map(todos.map(todo => [todo.id, todo.sessions.length]));
      const { changed, fresh } = await load();
      if (fresh) {
        const linked = todos.reduce((sum, todo) => sum + Math.max(0, todo.sessions.length - (before.get(todo.id) ?? 0)), 0);
        if (linked) toast(linked === 1 ? 'New session linked to its todo.' : `${linked} new sessions linked.`);
        await ctx.refreshSnapshot();
      }
      if (changed && ctx.isActive()) repaint();
    }, 4000);
  }

  // ── Sessions ──────────────────────────────────────────────
  function sessionIndex() {
    const entries = ctx.sessions();
    if (entries !== indexSource) {
      indexSource = entries;
      index = indexSlices(entries);
      combined.clear();
    }
    return index;
  }

  function summary(key) {
    if (!combined.has(key)) {
      const slices = sessionIndex().get(key);
      combined.set(key, slices ? ctx.combineSession(slices) : null);
    }
    return combined.get(key);
  }

  function linked(todo) {
    sessionIndex();
    return todo.sessions.map(ref => ({ ref, entry: summary(sessionKey(ref.source, ref.id)) }));
  }

  function stats(todo) {
    const entries = linked(todo).map(item => item.entry).filter(Boolean);
    return {
      entries,
      activeMs: entries.reduce((sum, entry) => sum + entry.activeMs, 0),
      tokens: entries.reduce((sum, entry) => sum + entry.tokens.total, 0),
      last: Math.max(0, ...entries.map(entry => entry.end)),
    };
  }

  function knownFolders() {
    const entries = ctx.allSessions();
    if (entries !== folderSource) {
      folderSource = entries;
      const last = new Map();
      for (const entry of entries) {
        if (entry.cwd?.startsWith('/')) last.set(entry.cwd, Math.max(last.get(entry.cwd) ?? 0, entry.end));
      }
      folders = [...last].sort((a, b) => b[1] - a[1]).map(([cwd]) => cwd);
    }
    return folders;
  }

  // ── Formatting ────────────────────────────────────────────
  const basename = path => path ? path.slice(path.lastIndexOf('/') + 1) || path : 'No project';
  function dateLabel(time) {
    const options = { month: 'short', day: 'numeric', timeZone: ctx.zone() };
    if (new Date(time).getFullYear() !== new Date().getFullYear()) options.year = 'numeric';
    return new Intl.DateTimeFormat('en-US', options).format(time);
  }
  function ago(time) {
    const minutes = Math.round((Date.now() - time) / 60_000);
    if (minutes < 1) return 'just now';
    if (minutes < 60) return `${minutes}m ago`;
    if (minutes < 24 * 60) return `${Math.round(minutes / 60)}h ago`;
    if (minutes < 48 * 60) return 'yesterday';
    if (minutes < 7 * 24 * 60) return `${Math.round(minutes / 1440)}d ago`;
    return dateLabel(time);
  }

  function priorityBadge(priority) {
    if (priority == null) return null;
    const badge = el('span', `todo-priority is-p${priority}`, 'P' + priority);
    badge.title = `Priority P${priority}`;
    return badge;
  }

  function statusMark(status) {
    const mark = el('span', `todo-mark is-${status}`, status === 'done' ? icon('check') : null);
    mark.setAttribute('aria-hidden', 'true');
    return mark;
  }

  // ── Toasts ────────────────────────────────────────────────
  function toast(message, action) {
    // Modal dialogs sit in the top layer, so toasts join the open one to stay visible.
    const host = [...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body;
    if (toasts.parentElement !== host) host.append(toasts);
    const close = button('toast-close', 'Dismiss', 'close');
    const node = el('div', 'toast', el('span', '', message));
    let timer;
    const dismiss = () => {
      clearTimeout(timer);
      node.remove();
    };
    if (action) {
      const run = el('button', 'toast-action', action.label);
      run.type = 'button';
      run.addEventListener('click', () => {
        dismiss();
        action.run();
      });
      node.append(run);
    }
    close.addEventListener('click', dismiss);
    node.append(close);
    toasts.append(node);
    while (toasts.children.length > 3) toasts.firstElementChild.remove();
    timer = setTimeout(dismiss, action ? 8000 : 4500);
    node.addEventListener('mouseenter', () => clearTimeout(timer));
    node.addEventListener('mouseleave', () => { timer = setTimeout(dismiss, 2500); });
  }

  function fail(error) {
    toast(error?.message || 'Something went wrong.');
  }

  // ── Lists and selection ───────────────────────────────────
  const find = id => todos.find(todo => todo.id === id);
  const findGroup = id => groups.find(group => group.id === id);

  // The address of the current list and selection.
  function hash() {
    if (list.kind === 'map') return selectedId ? 'plan/' + selectedId : 'plan';
    if (list.kind === 'group') return 'plan/group/' + list.group;
    return selectedId ? 'todo/' + selectedId : 'todo';
  }

  function applyRoute({ list: next, id }) {
    if (next && (next.kind !== list.kind || next.group !== list.group)) {
      list = next;
      store('worklog-todo-list', list);
      lingering.clear();
      showDone = false;
      if (next.kind === 'map') selectedId = null;
    }
    if (list.kind === 'group' && !findGroup(list.group)) list = { kind: 'open' };
    if (id) reveal(id);
  }

  function sections() {
    const query = ctx.query();
    const scoped = todos.filter(todo => matchesTodo(todo, query)
      && (inList(todo, list) || lingering.has(todo.id)));
    const groups = groupTodos(scoped);
    for (const group of groups) {
      group.draggable = group.status !== 'done' && !query;
      if (group.status !== 'done' || list.kind === 'done') continue;
      group.total = group.todos.length;
      group.collapsible = list.kind === 'project' || list.kind === 'group';
      if (!(group.collapsible && showDone)) group.todos = group.todos.filter(todo => lingering.has(todo.id));
    }
    return groups.filter(group => group.todos.length || group.collapsible);
  }

  const visibleIds = () => isMap() ? mapView.visibleIds() : sections().flatMap(group => group.todos.map(todo => todo.id));

  function setList(next) {
    flushAll();
    list = next;
    store('worklog-todo-list', list);
    lingering.clear();
    showDone = false;
    const ids = visibleIds();
    if (isMap()) selectedId = null;
    else selectedId = ids.includes(selectedId) ? selectedId : ids[0] ?? null;
    composerFor = null;
    ctx.setHash(hash());
    ctx.rerender();
    window.scrollTo(0, 0);
  }

  // Shows the todo, switching lists when the current one hides it.
  function reveal(id) {
    const todo = find(id);
    if (!todo) return false;
    if (isMap()) {
      if (todo.status === 'done') lingering.add(id);
    } else if (!inList(todo, list) && !lingering.has(id)) {
      list = todo.status === 'done' ? { kind: 'done' } : { kind: 'open' };
      store('worklog-todo-list', list);
      lingering.clear();
    }
    if (ctx.query() && !matchesTodo(todo, ctx.query())) ctx.clearQuery();
    selectedId = id;
    return true;
  }

  function select(id, { focusRow = false } = {}) {
    if (id === selectedId && detailBox?.firstElementChild) {
      if (focusRow) focusRowOf(id);
      return;
    }
    if (selectedId && selectedId !== id) flush(selectedId);
    if (composerFor !== id) composerFor = null;
    selectedId = id;
    ctx.setHash(hash());
    for (const row of isMap() ? [] : listBox?.querySelectorAll('.todo-row') ?? []) {
      const current = row.dataset.id === id;
      row.classList.toggle('is-selected', current);
      const main = row.querySelector('.todo-row-main');
      main.tabIndex = current ? 0 : -1;
      if (current) main.setAttribute('aria-current', 'true');
      else main.removeAttribute('aria-current');
    }
    paintDetail();
    if (focusRow) focusRowOf(id);
  }

  // Closes the details. Only the map has no selection to fall back to.
  function deselect() {
    if (selectedId) flush(selectedId);
    selectedId = null;
    composerFor = null;
    ctx.setHash(hash());
    paintDetail();
  }

  function focusRowOf(id) {
    if (isMap()) return mapView.focusNode(id);
    const main = listBox?.querySelector(`.todo-row[data-id="${CSS.escape(id)}"] .todo-row-main`);
    main?.focus({ preventScroll: false });
    main?.scrollIntoView({ block: 'nearest' });
  }

  function repaint() {
    paintSidebar();
    drawerRefresh?.();
    ctx.linksChanged?.();
    if (!ctx.isActive()) return;
    if (headingBox?.isConnected) {
      const next = heading();
      headingBox.replaceWith(next);
      headingBox = next;
    }
    paintList();
    if (!detailBox?.contains(document.activeElement)) paintDetail();
    else paintSessionsOnly();
  }

  // ── Mutations ─────────────────────────────────────────────
  async function create({ title, priority }, extra = {}) {
    const project = list.kind === 'project' ? list.project : '';
    const group = list.kind === 'group' ? list.group : undefined;
    const place = isMap() && !extra.place ? mapView.freeSpot() : undefined;
    const { todo } = await api('', { method: 'POST', body: { title, priority, project, group, place, ...extra } });
    const next = upsert(todo);
    if (!inList(next, list)) lingering.add(next.id);
    if (selectedId) flush(selectedId);
    selectedId = next.id;
    composerFor = null;
    ctx.setHash(hash());
    repaint();
    paintDetail();
    return next;
  }

  async function setStatus(id, status, { undoable = true } = {}) {
    const todo = find(id);
    if (!todo || todo.status === status) return;
    const previous = todo.status;
    const ready = status === 'done' ? unblockedBy(id, todos) : [];
    lingering.add(id);
    todo.status = status;
    todo.completed = status === 'done' ? Date.now() : null;
    repaint();
    paintStatus();
    try {
      upsert((await api('/' + id, { method: 'PATCH', body: { status } })).todo);
      const unblocked = ready.length === 1 ? ` “${ready[0].title}” is ready to start.` : ready.length ? ` ${count(ready.length, 'todo')} are ready to start.` : '';
      if (undoable && status === 'done') toast(`Completed “${todo.title}”.${unblocked}`, { label: 'Undo', run: () => setStatus(id, previous, { undoable: false }) });
    } catch (error) {
      todo.status = previous;
      fail(error);
      await load();
    }
    repaint();
    paintStatus();
  }

  async function setPriority(id, priority) {
    const todo = find(id);
    if (!todo || todo.priority === priority) return;
    const previous = todo.priority;
    todo.priority = priority;
    paintList();
    paintPriority();
    try {
      upsert((await api('/' + id, { method: 'PATCH', body: { priority } })).todo);
    } catch (error) {
      todo.priority = previous;
      fail(error);
      paintList();
      paintPriority();
    }
  }

  function draft(id, field, value) {
    const todo = find(id);
    if (!todo) return;
    drafts.set(id, { ...drafts.get(id), [field]: value });
    todo[field] = value;
    paintSaveState('Editing…');
    clearTimeout(saveTimers.get(id));
    saveTimers.set(id, setTimeout(() => flush(id), 700));
  }

  async function flush(id, { keepalive = false } = {}) {
    clearTimeout(saveTimers.get(id));
    saveTimers.delete(id);
    const patch = drafts.get(id);
    if (!patch) return;
    drafts.delete(id);
    if ('title' in patch && !patch.title.trim()) delete patch.title;
    if (!Object.keys(patch).length) return;
    paintSaveState('Saving…');
    try {
      const { todo } = await api('/' + id, { method: 'PATCH', body: patch, keepalive });
      upsert(todo);
      paintSaveState('Saved');
    } catch (error) {
      if (find(id)) drafts.set(id, { ...patch, ...drafts.get(id) });
      paintSaveState('Not saved');
      fail(error);
    }
  }

  function flushAll(keepalive = false) {
    for (const id of [...drafts.keys()]) flush(id, { keepalive });
  }
  window.addEventListener('pagehide', () => flushAll(true));

  async function patch(id, changes) {
    try {
      const { todo } = await api('/' + id, { method: 'PATCH', body: changes });
      upsert(todo);
      repaint();
      return true;
    } catch (error) {
      fail(error);
      return false;
    }
  }

  async function remove(id) {
    const position = todos.findIndex(todo => todo.id === id);
    if (position < 0) return;
    clearTimeout(saveTimers.get(id));
    saveTimers.delete(id);
    drafts.delete(id);
    const ids = visibleIds();
    const at = ids.indexOf(id);
    const [todo] = todos.splice(position, 1);
    const dependents = dependentsOf(id, todos);
    for (const other of dependents) other.dependsOn = other.dependsOn.filter(blocker => blocker !== id);
    if (selectedId === id) {
      selectedId = isMap() ? null : ids[at + 1] ?? ids[at - 1] ?? null;
      ctx.setHash(hash());
    }
    repaint();
    paintDetail();
    if (selectedId) focusRowOf(selectedId);
    else if (isMap()) mapView.focus();
    try {
      const result = await api('/' + id, { method: 'DELETE' });
      toast(`Deleted “${todo.title}”`, { label: 'Undo', run: () => restore(result.todo, result.index, result.dependents) });
    } catch (error) {
      todos.splice(position, 0, todo);
      for (const other of dependents) other.dependsOn.push(id);
      fail(error);
      repaint();
    }
  }

  async function restore(todo, at, dependents = []) {
    try {
      const { todo: back } = await api('', { method: 'POST', body: { restore: todo, index: at, dependents } });
      // Restoring also changes the todos that depended on it, so reload them all.
      await load();
      reveal(back.id);
      ctx.setHash(hash());
      repaint();
      paintDetail();
    } catch (error) {
      fail(error);
    }
  }

  async function reorder(order) {
    const byId = new Map(todos.map(todo => [todo.id, todo]));
    todos = order.map(id => byId.get(id)).filter(Boolean);
    paintList();
    try {
      await api('/order', { method: 'POST', body: { ids: order } });
    } catch (error) {
      fail(error);
      await load();
      repaint();
    }
  }

  function move(id, delta) {
    const group = sections().find(section => section.draggable && section.todos.some(todo => todo.id === id));
    if (!group) return;
    // Priority decides the order first, so manual moves stay among todos of the same priority.
    const rank = priorityRank(find(id));
    const ids = group.todos.filter(todo => priorityRank(todo) === rank).map(todo => todo.id);
    const at = ids.indexOf(id);
    if (at + delta < 0 || at + delta >= ids.length) return;
    reorder(moveWithin(todos.map(todo => todo.id), ids, id, at + delta));
    focusRowOf(id);
  }

  async function linkSession(todo, ref) {
    const { todo: next } = await api(`/${todo.id}/sessions`, { method: 'POST', body: ref });
    upsert(next);
    repaint();
  }

  async function unlinkSession(todo, ref, undoable = true) {
    try {
      const params = new URLSearchParams(ref);
      const { todo: next } = await api(`/${todo.id}/sessions?${params}`, { method: 'DELETE' });
      upsert(next);
      repaint();
      if (undoable) toast('Session unlinked.', { label: 'Undo', run: () => linkSession(next, ref).catch(fail) });
    } catch (error) {
      fail(error);
    }
  }

  // ── Dependencies, groups and layout ─────────────────────
  async function addBlocker(id, blockerId) {
    const { todo } = await api(`/${id}/blockers`, { method: 'POST', body: { id: blockerId } });
    upsert(todo);
    repaint();
    return todo;
  }

  async function removeBlocker(id, blockerId, undoable = true) {
    try {
      const { todo } = await api(`/${id}/blockers/${blockerId}`, { method: 'DELETE' });
      upsert(todo);
      repaint();
      if (undoable) toast('Dependency removed.', { label: 'Undo', run: () => addBlocker(id, blockerId).catch(fail) });
    } catch (error) {
      fail(error);
    }
  }

  // Applies positions and memberships at once, then saves them in one request.
  async function saveLayout(changes) {
    for (const [id, change] of Object.entries(changes.todos ?? {})) {
      const todo = find(id);
      if (!todo) continue;
      if ('place' in change) todo.place = change.place;
      if ('group' in change) todo.group = change.group;
    }
    for (const [id, change] of Object.entries(changes.groups ?? {})) {
      const group = findGroup(id);
      if (!group) continue;
      if ('place' in change) group.place = change.place;
      if ('size' in change) group.size = change.size;
    }
    let saved = true;
    try {
      const data = await api('/layout', { method: 'POST', body: changes });
      const touched = new Set(Object.keys(changes.todos ?? {}));
      for (const todo of data.todos) if (touched.has(todo.id)) upsert(todo);
      groups = data.groups;
    } catch (error) {
      saved = false;
      fail(error);
      await load();
    }
    repaint();
    return saved;
  }

  // The positions and memberships `saveLayout` would change, for undo.
  function layoutSnapshot(changes) {
    const before = { todos: {}, groups: {} };
    for (const [id, change] of Object.entries(changes.todos ?? {})) {
      const todo = find(id);
      if (!todo) continue;
      before.todos[id] = {};
      if ('place' in change) before.todos[id].place = todo.place;
      if ('group' in change) before.todos[id].group = todo.group;
    }
    for (const [id, change] of Object.entries(changes.groups ?? {})) {
      const group = findGroup(id);
      if (!group) continue;
      before.groups[id] = { place: group.place };
      if ('size' in change) before.groups[id].size = group.size ?? null;
    }
    return before;
  }

  async function createGroup(input) {
    const { group, todos: after } = await api('/groups', { method: 'POST', body: input });
    groups.push(group);
    const members = new Set(input.members ?? []);
    for (const todo of after) if (members.has(todo.id)) upsert(todo);
    repaint();
    return group;
  }

  async function updateGroup(id, changes) {
    try {
      const { group } = await api('/groups/' + id, { method: 'PATCH', body: changes });
      groups = groups.map(item => item.id === id ? group : item);
      repaint();
      if (list.kind === 'group' && list.group === id) ctx.rerender();
      return group;
    } catch (error) {
      fail(error);
      return null;
    }
  }

  async function removeGroup(id) {
    const group = findGroup(id);
    if (!group) return;
    try {
      const result = await api('/groups/' + id, { method: 'DELETE' });
      groups = groups.filter(item => item.id !== id);
      for (const todo of todos) if (todo.group === id) todo.group = null;
      if (list.kind === 'group' && list.group === id) setList({ kind: 'map' });
      else repaint();
      toast(`Deleted the group “${groupLabel(group, ctx.today())}”. Its todos were kept.`, {
        label: 'Undo',
        run: () => createGroup({ restore: result.group, members: result.members }).catch(fail),
      });
    } catch (error) {
      fail(error);
    }
  }

  // Moves a past group's unfinished todos into today's group, making it when needed.
  async function carryOver(id) {
    const today = ctx.today();
    const moving = todos.filter(todo => todo.group === id && todo.status !== 'done').map(todo => todo.id);
    if (!moving.length || !today) return;
    const target = dayGroup(groups, today);
    try {
      if (target) {
        const changes = { todos: Object.fromEntries(moving.map(other => [other, { group: target.id, place: null }])) };
        const before = layoutSnapshot(changes);
        await saveLayout(changes);
        toast(`Moved ${count(moving.length, 'todo')} to today.`, { label: 'Undo', run: () => saveLayout(before) });
      } else {
        const place = findGroup(id)?.place ?? null;
        await createGroup({ date: today, place, members: moving });
        toast(`Moved ${count(moving.length, 'todo')} to today.`);
      }
    } catch (error) {
      fail(error);
    }
  }

  // ── Sidebar ───────────────────────────────────────────────
  function paintSidebar() {
    const lists = document.getElementById('todo-lists');
    const projects = document.getElementById('todo-projects');
    if (!lists) return;
    const counts = todoCounts(todos);
    const item = (label, glyph, amount, target) => {
      const current = list.kind === target.kind && (target.kind !== 'project' || list.project === target.project)
        && (target.kind !== 'group' || list.group === target.group);
      const node = el('button', 'todo-nav-item', glyph, el('span', 'todo-nav-label', label),
        el('span', 'todo-nav-count', amount ? number.format(amount) : ''));
      node.type = 'button';
      if (current) node.setAttribute('aria-current', 'page');
      node.addEventListener('click', () => {
        if (!current) setList(target);
      });
      return node;
    };
    lists.replaceChildren(
      item('Open', icon('circle'), counts.open, { kind: 'open' }),
      item('In progress', icon('progress'), counts.doing, { kind: 'doing' }),
      item('Done', icon('check'), counts.done, { kind: 'done' }));
    const plan = document.getElementById('todo-plan');
    const today = ctx.today();
    const map = item('Map', icon('map'), counts.ready, { kind: 'map' });
    map.title = `${count(counts.ready, 'todo')} ready to start`;
    const shownGroups = sortGroups(groups).filter(group => (counts.groups.get(group.id)?.open || !isPastGroup(group, today))
      || (list.kind === 'group' && list.group === group.id));
    plan?.replaceChildren(map, ...shownGroups.map(group => {
      const tally = counts.groups.get(group.id) ?? { open: 0, done: 0, total: 0 };
      const node = item(groupLabel(group, today), icon('frame'), tally.open, { kind: 'group', group: group.id });
      node.title = [group.date ? longDayName(group.date) : null, `${tally.done} of ${tally.total} done`].filter(Boolean).join(' · ');
      if (isPastGroup(group, today) && tally.open) node.classList.add('is-overdue');
      if (!tally.open) node.classList.add('is-quiet');
      return node;
    }));
    const entries = [...counts.projects].sort(([a, x], [b, y]) => (a === '') - (b === '') || y.open - x.open || basename(a).localeCompare(basename(b)));
    projects.replaceChildren(...entries.map(([project, tally]) => {
      const dot = el('span', `todo-nav-dot tone-${ctx.tone(project) ?? 'none'}`);
      const node = item(basename(project), dot, tally.open, { kind: 'project', project });
      node.title = project || 'Todos without a project folder';
      if (!tally.open) node.classList.add('is-quiet');
      return node;
    }));
    if (!entries.length) projects.append(el('p', 'sidebar-empty', 'Projects appear when a todo has a folder.'));
    document.getElementById('todo-project-count').textContent = entries.length ? number.format(entries.length) : '';
  }

  // ── List column ───────────────────────────────────────────
  function buildQuickAdd() {
    const input = el('input', 'todo-add-input');
    input.type = 'text';
    input.placeholder = 'Add a todo';
    input.maxLength = 500;
    input.autocomplete = 'off';
    input.setAttribute('aria-label', 'New todo');
    const hint = el('kbd', 'todo-add-hint', 'N');
    const preview = el('span', 'todo-add-priority');
    preview.title = 'Priority from the P0, P1 or P2 word you typed';
    const form = el('form', 'todo-add', icon('plus'), input, preview, hint);
    const paintPreview = () => {
      const { priority } = parseQuickAdd(input.value);
      preview.replaceChildren(priority == null ? '' : priorityBadge(priority));
      hint.textContent = input.value ? '↵' : 'N';
    };
    input.addEventListener('input', paintPreview);
    input.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        input.value = '';
        paintPreview();
        if (selectedId) focusRowOf(selectedId);
        else input.blur();
      }
      if (event.key === 'ArrowDown' && !input.value) {
        event.preventDefault();
        const first = visibleIds()[0];
        if (first) select(first, { focusRow: true });
      }
    });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const typed = input.value;
      const parsed = parseQuickAdd(typed);
      if (!parsed.title) return;
      input.value = '';
      paintPreview();
      try {
        await create(parsed);
      } catch (error) {
        if (!input.value) input.value = typed;
        paintPreview();
        fail(error);
      }
    });
    return { form, input };
  }

  // The metadata line shared by list rows and map nodes.
  let rowIndex = new Map();
  function rowMeta(todo, { project: showProject = true, group: showGroup = true } = {}) {
    const info = stats(todo);
    const meta = el('span', 'todo-row-meta');
    if (showProject && todo.project) {
      const project = el('span', `todo-row-project tone-${ctx.tone(todo.project) ?? 'none'}`, el('span', 'tl-dot'), basename(todo.project));
      project.title = todo.project;
      meta.append(project);
    }
    const blockers = todo.status === 'done' ? [] : openBlockers(todo, rowIndex);
    if (blockers.length) {
      const label = blockers.length === 1 ? blockers[0].title : count(blockers.length, 'todo');
      const chip = el('span', 'todo-row-blocked', icon('lock'), el('span', '', 'Blocked by ' + label));
      chip.title = 'Blocked by ' + blockers.map(other => `“${other.title}”`).join(', ');
      meta.append(chip);
    }
    const group = showGroup && todo.group ? findGroup(todo.group) : null;
    if (group) {
      const past = isPastGroup(group, ctx.today()) && todo.status !== 'done';
      const chip = el('span', `todo-row-group${past ? ' is-overdue' : ''}`, icon('frame'), groupLabel(group, ctx.today()));
      chip.title = group.date ? longDayName(group.date) : 'Group';
      meta.append(chip);
    }
    if (todo.launches.length) meta.append(el('span', 'todo-row-pending', el('span', 'todo-pulse'), 'Waiting for session'));
    else if (todo.sessions.length) {
      meta.append(el('span', 'todo-row-sessions', icon('layers'), number.format(todo.sessions.length)));
      if (info.last) meta.append(el('span', '', ago(info.last)));
    }
    if (todo.status === 'done' && todo.completed) meta.append(el('span', '', 'Done ' + dateLabel(todo.completed)));
    if (todo.notes.trim()) meta.append(el('span', 'todo-row-notes', icon('file')));
    return meta.childNodes.length ? meta : null;
  }

  function todoRow(todo, group) {
    const selected = todo.id === selectedId;
    const check = el('button', `todo-check is-${todo.status}`, icon('check'));
    check.type = 'button';
    check.tabIndex = -1;
    const checkLabel = todo.status === 'done' ? 'Mark as not done' : 'Mark as done';
    check.setAttribute('aria-label', checkLabel);
    check.title = checkLabel;
    check.addEventListener('click', () => setStatus(todo.id, todo.status === 'done' ? 'todo' : 'done'));

    const meta = rowMeta(todo, { project: list.kind !== 'project', group: list.kind !== 'group' });
    const blocked = todo.status === 'done' ? [] : openBlockers(todo, rowIndex);

    const title = el('span', 'todo-row-title', priorityBadge(todo.priority), el('span', 'todo-row-text', todo.title));
    const main = el('button', 'todo-row-main', title, meta);
    main.type = 'button';
    main.tabIndex = selected ? 0 : -1;
    if (selected) main.setAttribute('aria-current', 'true');
    main.setAttribute('aria-label', [todo.title, todo.priority == null ? null : 'P' + todo.priority, statusLabels[todo.status],
      blocked.length ? 'blocked' : null, todo.sessions.length ? count(todo.sessions.length, 'session') : null].filter(Boolean).join(', '));
    main.addEventListener('click', () => select(todo.id));

    const row = el('li', `todo-row is-${todo.status}${selected ? ' is-selected' : ''}${blocked.length ? ' is-blocked' : ''}`, check, main);
    row.dataset.id = todo.id;
    if (group.draggable) {
      const grip = el('span', 'todo-grip', icon('grip'));
      grip.title = 'Drag to reorder';
      row.append(grip);
      row.draggable = true;
      row.addEventListener('dragstart', event => {
        dragId = todo.id;
        row.classList.add('is-dragging');
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', todo.title);
      });
      row.addEventListener('dragend', () => {
        dragId = null;
        row.classList.remove('is-dragging');
        listBox.querySelectorAll('.is-drop-before, .is-drop-after').forEach(node => node.classList.remove('is-drop-before', 'is-drop-after'));
      });
      row.addEventListener('dragover', event => {
        const dragged = group.todos.find(item => item.id === dragId);
        if (!dragged || dragId === todo.id || priorityRank(dragged) !== priorityRank(todo)) return;
        event.preventDefault();
        const bounds = row.getBoundingClientRect();
        const after = event.clientY > bounds.top + bounds.height / 2;
        row.classList.toggle('is-drop-after', after);
        row.classList.toggle('is-drop-before', !after);
      });
      row.addEventListener('dragleave', () => row.classList.remove('is-drop-before', 'is-drop-after'));
      row.addEventListener('drop', event => {
        if (!dragId || dragId === todo.id) return;
        event.preventDefault();
        const ids = group.todos.filter(item => priorityRank(item) === priorityRank(todo)).map(item => item.id);
        const rest = ids.filter(id => id !== dragId);
        const target = rest.indexOf(todo.id) + (row.classList.contains('is-drop-after') ? 1 : 0);
        reorder(moveWithin(todos.map(item => item.id), ids, dragId, target));
      });
    }
    return row;
  }

  function paintList() {
    rowIndex = byIdOf(todos);
    if (isMap()) return mapView.paint();
    if (!listBox) return;
    const focusedId = listBox.contains(document.activeElement) ? document.activeElement.closest('.todo-row')?.dataset.id : null;
    const groups = sections();
    listBox.replaceChildren();
    for (const group of groups) {
      const heading = el('div', 'todo-group-heading', el('span', '', statusLabels[group.status]),
        el('span', 'todo-group-count', number.format(group.total ?? group.todos.length)));
      if (group.collapsible) {
        const toggle = el('button', 'todo-done-toggle', showDone ? 'Hide' : 'Show');
        toggle.type = 'button';
        toggle.setAttribute('aria-expanded', String(showDone));
        toggle.addEventListener('click', () => {
          showDone = !showDone;
          paintList();
        });
        heading.append(toggle);
      }
      const items = el('ul', 'todo-items', ...group.todos.map(todo => todoRow(todo, group)));
      items.setAttribute('aria-label', statusLabels[group.status]);
      listBox.append(el('section', `todo-group is-${group.status}`, heading, items));
    }
    if (!groups.length) listBox.append(emptyList());
    if (focusedId) focusRowOf(focusedId);
  }

  function emptyList() {
    const query = ctx.query();
    if (query) {
      const clear = el('button', 'plain-button', 'Clear search');
      clear.type = 'button';
      clear.addEventListener('click', () => ctx.clearQuery());
      return el('div', 'todo-empty', el('strong', '', 'No matching todos'), el('p', '', 'Try a different search.'), clear);
    }
    const messages = {
      open: ['Nothing open', 'Add a todo above, then start an agent session from it.'],
      doing: ['Nothing in progress', 'Starting a session from a todo moves it here.'],
      done: ['Nothing done yet', 'Completed todos are kept here.'],
      project: ['No todos for this project', 'Todos you add here use this folder.'],
      group: ['Nothing in this group', 'Todos you add here join it. You can also drag todos into its frame on the map.'],
    };
    const [heading, message] = messages[list.kind];
    return el('div', 'todo-empty', el('strong', '', heading), el('p', '', message));
  }

  function onListKey(event) {
    const row = event.target.closest?.('.todo-row');
    if (!row || !event.target.matches('.todo-row-main')) return;
    const id = row.dataset.id;
    const ids = visibleIds();
    const at = ids.indexOf(id);
    const todo = find(id);
    const plain = !event.metaKey && !event.ctrlKey && !event.altKey;
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && event.altKey) move(id, event.key === 'ArrowDown' ? 1 : -1);
    else if (event.key === 'ArrowDown' && plain) {
      if (ids[at + 1]) select(ids[at + 1], { focusRow: true });
    }
    else if (event.key === 'ArrowUp' && plain) {
      if (ids[at - 1]) select(ids[at - 1], { focusRow: true });
      else quickAdd.input.focus();
    } else if (event.key === 'Home' && plain) select(ids[0], { focusRow: true });
    else if (event.key === 'End' && plain) select(ids.at(-1), { focusRow: true });
    else if (event.key === 'Enter' && plain) {
      select(id);
      detailBox.querySelector('.todo-title-input')?.focus();
    } else if (event.key.toLowerCase() === 'x' && plain) setStatus(id, todo.status === 'done' ? 'todo' : 'done');
    else if (event.key.toLowerCase() === 's' && plain) setStatus(id, todo.status === 'doing' ? 'todo' : 'doing');
    else if (['0', '1', '2'].includes(event.key) && plain) {
      const priority = Number(event.key);
      setPriority(id, todo.priority === priority ? null : priority);
    }
    else if ((event.key === 'Delete' || event.key === 'Backspace') && (plain || event.metaKey)) remove(id);
    else return;
    event.preventDefault();
  }

  // ── Detail column ─────────────────────────────────────────
  function paintSaveState(text) {
    if (!saveLabel) return;
    saveLabel.textContent = text;
    saveLabel.dataset.state = text === 'Saved' ? 'saved' : text === 'Not saved' ? 'error' : 'busy';
    if (text === 'Saved') setTimeout(() => { if (saveLabel?.textContent === 'Saved') saveLabel.textContent = ''; }, 1600);
  }

  function paintStatus() {
    const todo = find(selectedId);
    if (!todo || !detailBox) return;
    for (const option of detailBox.querySelectorAll('.todo-status button')) {
      option.setAttribute('aria-pressed', String(option.dataset.status === todo.status));
    }
    const dates = detailBox.querySelector('.todo-dates');
    if (dates) dates.replaceWith(datesLine(todo));
  }

  function paintPriority() {
    const todo = find(selectedId);
    for (const option of detailBox?.querySelectorAll('.todo-priority-pick button') ?? []) {
      option.setAttribute('aria-pressed', String(option.dataset.priority === String(todo?.priority ?? '')));
    }
  }

  function autosize(area) {
    area.style.height = 'auto';
    area.style.height = area.scrollHeight + 2 + 'px';
  }
  let resizeFrame;
  window.addEventListener('resize', () => {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => detailBox?.querySelectorAll('textarea').forEach(autosize));
  });

  function datesLine(todo) {
    const parts = [`Created ${dateLabel(todo.created)}`];
    if (todo.status === 'done' && todo.completed) parts.push(`Done ${dateLabel(todo.completed)}`);
    parts.push(`Updated ${ago(todo.updated)}`);
    return el('p', 'todo-dates', parts.join(' · '));
  }

  // A native select of folders from the history, plus a typed path for anything else.
  function folderPicker(value, onChange, { empty = 'No project', label = 'Project folder' } = {}) {
    const select = el('select', 'todo-select');
    select.setAttribute('aria-label', label);
    const options = knownFolders();
    const add = (path, text) => {
      const option = el('option', '', text);
      option.value = path;
      select.append(option);
    };
    add('', empty);
    const recent = el('optgroup');
    recent.label = 'Folders from your sessions';
    for (const path of value && !options.includes(value) ? [value, ...options] : options) {
      const option = el('option', '', `${basename(path)} — ${ctx.parentPath(path) || '/'}`);
      option.value = path;
      recent.append(option);
    }
    if (recent.children.length) select.append(recent);
    add('\0other', 'Other folder…');
    select.value = value;
    const path = el('code', 'todo-folder-path', value || '');
    const custom = el('input', 'todo-folder-input');
    custom.type = 'text';
    custom.placeholder = '/Users/you/project — press Return';
    custom.setAttribute('aria-label', 'Folder path');
    custom.hidden = true;
    custom.spellcheck = false;
    const wrap = el('div', 'todo-folder', select, custom, value ? path : null);
    let current = value;
    async function choose(next) {
      if (next === current) return;
      const ok = await onChange(next);
      if (ok === false) {
        select.value = current;
        return;
      }
      current = next;
      path.textContent = next;
      if (next && !path.isConnected) wrap.append(path);
      if (!next) path.remove();
    }
    select.addEventListener('change', () => {
      if (select.value !== '\0other') {
        custom.hidden = true;
        choose(select.value);
        return;
      }
      custom.hidden = false;
      custom.value = current || '';
      custom.focus();
      custom.select();
    });
    custom.addEventListener('keydown', async event => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        custom.hidden = true;
        select.value = current;
        select.focus();
      }
      if (event.key !== 'Enter') return;
      event.preventDefault();
      const next = custom.value.trim().replace(/^~(?=\/|$)/, home);
      if (!next.startsWith('/')) {
        toast('Enter an absolute folder path, such as /Users/you/project.');
        return;
      }
      await choose(next);
      if (current === next) {
        if (![...select.options].some(option => option.value === next)) {
          const option = el('option', '', `${basename(next)} — ${ctx.parentPath(next) || '/'}`);
          option.value = next;
          select.insertBefore(option, select.lastElementChild);
        }
        select.value = next;
        custom.hidden = true;
      }
    });
    return wrap;
  }

  function todoCard(todo) {
    const status = el('div', 'todo-status');
    status.setAttribute('role', 'group');
    status.setAttribute('aria-label', 'Status');
    for (const key of ['todo', 'doing', 'done']) {
      const option = el('button', '', statusMark(key), statusLabels[key]);
      option.type = 'button';
      option.dataset.status = key;
      option.setAttribute('aria-pressed', String(todo.status === key));
      option.addEventListener('click', () => setStatus(todo.id, key));
      status.append(option);
    }
    saveLabel = el('span', 'todo-save-state');
    saveLabel.setAttribute('aria-live', 'polite');
    const trash = button('icon-button todo-delete', 'Delete todo', 'trash');
    trash.addEventListener('click', () => remove(todo.id));

    const title = el('textarea', 'todo-title-input');
    title.rows = 1;
    title.maxLength = 500;
    title.value = todo.title;
    title.setAttribute('aria-label', 'Title');
    title.addEventListener('input', () => {
      const value = title.value.replace(/\n/g, ' ');
      if (value !== title.value) title.value = value;
      autosize(title);
      draft(todo.id, 'title', value);
      const shown = value || serverCopy.get(todo.id)?.title || '';
      if (isMap()) mapView.retitle(todo.id, shown);
      const row = listBox?.querySelector(`.todo-row[data-id="${CSS.escape(todo.id)}"] .todo-row-text`);
      if (row) row.textContent = shown;
    });
    title.addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        notes.focus();
      }
      if (event.key === 'Escape') {
        event.stopPropagation();
        focusRowOf(todo.id);
      }
    });
    title.addEventListener('blur', () => {
      if (!title.value.trim()) {
        const saved = serverCopy.get(todo.id)?.title ?? '';
        title.value = saved;
        const current = find(todo.id);
        if (current) current.title = saved;
        const pending = drafts.get(todo.id);
        if (pending) delete pending.title;
        paintList();
        autosize(title);
      }
      flush(todo.id);
    });

    const notes = el('textarea', 'todo-notes');
    notes.value = todo.notes;
    notes.placeholder = 'Notes, context, acceptance criteria…';
    notes.setAttribute('aria-label', 'Notes');
    notes.addEventListener('input', () => {
      autosize(notes);
      draft(todo.id, 'notes', notes.value);
    });
    notes.addEventListener('keydown', event => {
      if (event.key === 'Escape' || (event.key === 'Enter' && (event.metaKey || event.ctrlKey))) {
        event.preventDefault();
        event.stopPropagation();
        flush(todo.id);
        focusRowOf(todo.id);
      }
    });
    notes.addEventListener('blur', () => flush(todo.id));

    const project = folderPicker(todo.project, next => patch(todo.id, { project: next }));
    const priority = el('div', 'todo-priority-pick');
    priority.setAttribute('role', 'group');
    priority.setAttribute('aria-label', 'Priority');
    for (const value of [null, ...priorities]) {
      const option = el('button', value == null ? 'is-none' : `is-p${value}`, value == null ? 'None' : 'P' + value);
      option.type = 'button';
      option.dataset.priority = value ?? '';
      option.setAttribute('aria-pressed', String((todo.priority ?? null) === value));
      option.title = value == null ? 'No priority' : `P${value} · press ${value} on a selected row`;
      option.addEventListener('click', () => setPriority(todo.id, value));
      priority.append(option);
    }
    const field = (label, control) => el('div', 'todo-field', el('span', 'todo-field-label', label), control);
    const card = el('section', `todo-card${todo.project ? ' tone-' + (ctx.tone(todo.project) ?? 'none') : ''}`,
      el('div', 'todo-card-toolbar', status, saveLabel, trash),
      title, datesLine(todo),
      el('div', 'todo-fields', field('Priority', priority), field('Project', project), field('Group', groupPicker(todo)),
        field('Blocked by', dependencyField(todo, 'before')), field('Blocks', dependencyField(todo, 'after')), field('Notes', notes)));
    requestAnimationFrame(() => {
      autosize(title);
      autosize(notes);
    });
    return card;
  }

  // Opens a todo from a chip or menu, in the map or in a list that shows it.
  function openTodo(id) {
    const todo = find(id);
    if (!todo) return;
    if (isMap()) {
      if (todo.status === 'done') lingering.add(id);
      select(id);
      mapView.reveal(id);
      return;
    }
    if (!inList(todo, list) && !lingering.has(id)) {
      flushAll();
      reveal(id);
      ctx.setHash(hash());
      ctx.rerender();
      return;
    }
    select(id, { focusRow: true });
  }

  async function createQuiet(body) {
    const { todo } = await api('', { method: 'POST', body });
    return upsert(todo);
  }

  function groupPicker(todo) {
    const today = ctx.today();
    const select = el('select', 'todo-select');
    select.setAttribute('aria-label', 'Group');
    const add = (value, text, parent = select) => {
      const option = el('option', '', text);
      option.value = value;
      parent.append(option);
    };
    add('', 'No group');
    const current = el('optgroup');
    current.label = 'Groups';
    for (const group of sortGroups(groups).filter(group => group.id === todo.group || !isPastGroup(group, today))) {
      const label = groupLabel(group, today);
      const day = group.date ? dayName(group.date) : '';
      add(group.id, day && day !== label ? `${label} · ${day}` : label, current);
    }
    if (current.children.length) select.append(current);
    const make = el('optgroup');
    make.label = 'New group';
    if (today && !dayGroup(groups, today)) add('\0today', 'Today', make);
    if (today && !dayGroup(groups, shiftDay(today, 1))) add('\0tomorrow', 'Tomorrow', make);
    add('\0named', 'Named group…', make);
    select.append(make);
    select.value = todo.group ?? '';
    const name = el('input', 'todo-folder-input');
    name.type = 'text';
    name.placeholder = 'Group name — press Return';
    name.maxLength = 120;
    name.setAttribute('aria-label', 'New group name');
    name.hidden = true;
    const join = async input => {
      try {
        await createGroup({ ...input, members: [todo.id] });
        paintDetail();
        detailBox?.querySelector('.todo-select[aria-label="Group"]')?.focus();
      } catch (error) {
        fail(error);
        select.value = todo.group ?? '';
      }
    };
    select.addEventListener('change', async () => {
      const value = select.value;
      name.hidden = value !== '\0named';
      if (value === '\0named') {
        name.value = '';
        name.focus();
      } else if (value === '\0today' || value === '\0tomorrow') {
        await join({ date: value === '\0today' ? today : shiftDay(today, 1) });
      } else if (!await patch(todo.id, { group: value || null })) {
        select.value = find(todo.id)?.group ?? '';
      }
    });
    name.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        name.hidden = true;
        select.value = todo.group ?? '';
        select.focus();
      }
      if (event.key !== 'Enter') return;
      event.preventDefault();
      if (name.value.trim()) join({ name: name.value });
    });
    return el('div', 'todo-folder', select, name);
  }

  // Chips for the todos this one waits for ("before") or holds up ("after"), with a menu to add more.
  function dependencyField(todo, kind) {
    const byId = byIdOf(todos);
    const others = kind === 'before' ? todo.dependsOn.map(id => byId.get(id)).filter(Boolean) : dependentsOf(todo.id, todos);
    const wrap = el('div', 'todo-deps');
    wrap.dataset.kind = kind;
    for (const other of others) {
      const open = el('button', `todo-dep-chip is-${other.status}`, statusMark(other.status), el('span', 'todo-dep-title', other.title));
      open.type = 'button';
      open.title = `Open “${other.title}”`;
      open.addEventListener('click', () => openTodo(other.id));
      const remove = button('todo-dep-remove', kind === 'before' ? `Remove “${other.title}” as a blocker` : `Stop blocking “${other.title}”`, 'close');
      remove.addEventListener('click', async () => {
        await (kind === 'before' ? removeBlocker(todo.id, other.id) : removeBlocker(other.id, todo.id));
        paintDetail();
        detailBox?.querySelector(`.todo-deps[data-kind="${kind}"] .todo-dep-add`)?.focus();
      });
      wrap.append(el('span', `todo-dep is-${other.status}`, open, remove));
    }
    const add = el('button', 'todo-dep-add', icon('plus'), kind === 'before' ? 'Add blocker' : 'Add');
    add.type = 'button';
    add.title = kind === 'before' ? 'Choose a todo that must finish first' : 'Choose a todo that waits for this one';
    add.setAttribute('aria-haspopup', 'listbox');
    add.setAttribute('aria-expanded', 'false');
    add.addEventListener('click', () => dependencyMenu(todo, kind, wrap, add));
    wrap.append(add);
    return wrap;
  }

  let closeDependencyMenu = null;
  function dependencyMenu(todo, kind, host, trigger) {
    if (closeDependencyMenu) return closeDependencyMenu();
    const byId = byIdOf(todos);
    const order = new Map(todos.map((other, at) => [other.id, at]));
    const input = el('input', 'todo-menu-search');
    input.type = 'text';
    input.placeholder = 'Find a todo or name a new one…';
    input.autocomplete = 'off';
    input.spellcheck = false;
    const listId = 'dep-menu-' + Math.random().toString(36).slice(2);
    const scroller = el('ul', 'todo-menu-list');
    scroller.setAttribute('role', 'group');
    const footer = el('ul', 'todo-menu-footer');
    footer.setAttribute('role', 'group');
    const options = el('div', 'todo-menu-options', scroller, footer);
    options.id = listId;
    options.setAttribute('role', 'listbox');
    options.setAttribute('aria-label', kind === 'before' ? 'Todos that could block this one' : 'Todos this one could block');
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-expanded', 'true');
    input.setAttribute('aria-controls', listId);
    input.setAttribute('aria-autocomplete', 'list');
    const menu = el('div', 'todo-menu todo-dep-menu', el('div', 'todo-menu-search-row', icon('search'), input), options);
    let items = [];
    let active = 0;
    const allowed = other => other.id !== todo.id && other.status !== 'done' && (kind === 'before'
      ? !todo.dependsOn.includes(other.id) && !createsCycle(byId, other.id, todo.id)
      : !other.dependsOn.includes(todo.id) && !createsCycle(byId, todo.id, other.id));

    function close(focusTrigger = true) {
      menu.remove();
      closeDependencyMenu = null;
      document.removeEventListener('pointerdown', outside, true);
      trigger.setAttribute('aria-expanded', 'false');
      if (focusTrigger) trigger.focus();
    }
    function outside(event) {
      if (!menu.contains(event.target) && event.target !== trigger && !trigger.contains(event.target)) close(false);
    }
    function highlight(index) {
      active = Math.max(0, Math.min(items.length - 1, index));
      for (const [at, item] of items.entries()) item.node.setAttribute('aria-selected', String(at === active));
      const current = items[active]?.node;
      if (current) {
        input.setAttribute('aria-activedescendant', current.id);
        current.scrollIntoView({ block: 'nearest' });
      }
    }
    async function choose(item) {
      close(false);
      try {
        let other = item.todo;
        if (!other) {
          const parsed = parseQuickAdd(item.title);
          other = await createQuiet({ ...parsed, project: todo.project, dependsOn: kind === 'after' ? [todo.id] : [] });
          if (kind === 'before') await addBlocker(todo.id, other.id);
          else repaint();
        } else if (kind === 'before') await addBlocker(todo.id, other.id);
        else await addBlocker(other.id, todo.id);
      } catch (error) {
        fail(error);
      }
      paintDetail();
      detailBox?.querySelector(`.todo-deps[data-kind="${kind}"] .todo-dep-add`)?.focus();
    }
    function paintOptions() {
      const query = input.value.trim().toLocaleLowerCase();
      const candidates = todos.filter(other => allowed(other) && matchesTodo(other, query))
        .sort((a, b) => (a.project === todo.project ? 0 : 1) - (b.project === todo.project ? 0 : 1)
          || (a.status === 'doing' ? 0 : 1) - (b.status === 'doing' ? 0 : 1)
          || priorityRank(a) - priorityRank(b) || order.get(a.id) - order.get(b.id));
      items = candidates.map(other => ({ todo: other }));
      if (input.value.trim()) items.push({ title: input.value.trim() });
      scroller.replaceChildren();
      footer.replaceChildren();
      footer.hidden = !input.value.trim();
      if (!candidates.length) scroller.append(el('li', 'todo-menu-empty', query ? 'No open todo matches. A todo that would make a loop is left out.' : 'No other open todos can be linked.'));
      for (const [at, item] of items.entries()) {
        const node = item.todo
          ? el('li', 'todo-menu-item', statusMark(item.todo.status),
            el('span', 'todo-menu-title', priorityBadge(item.todo.priority), el('span', '', item.todo.title)),
            item.todo.project ? el('span', 'todo-menu-project', basename(item.todo.project)) : null)
          : el('li', 'todo-menu-item is-create', icon('plus'), el('span', 'todo-menu-title', el('span', '', `New todo “${item.title}”`)));
        node.id = `${listId}-${at}`;
        node.setAttribute('role', 'option');
        node.addEventListener('pointerenter', () => highlight(at));
        node.addEventListener('click', () => choose(item));
        item.node = node;
        (item.todo ? scroller : footer).append(node);
      }
      highlight(0);
    }
    input.addEventListener('input', paintOptions);
    input.addEventListener('keydown', event => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        highlight(active + (event.key === 'ArrowDown' ? 1 : -1));
      } else if (event.key === 'Enter') {
        event.preventDefault();
        if (items[active]) choose(items[active]);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close();
      } else if (event.key === 'Tab') close(false);
    });
    host.append(menu);
    trigger.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', outside, true);
    closeDependencyMenu = close;
    paintOptions();
    input.focus();
  }

  function sessionsCard(todo) {
    const items = linked(todo);
    const { entries, activeMs, tokens, last } = stats(todo);
    const hidden = items.filter(item => !item.entry && ctx.allSessions().some(entry => (entry.source ?? 'codex') === item.ref.source && entry.id === item.ref.id));
    const missing = items.filter(item => !item.entry && !hidden.includes(item));

    const start = el('button', 'report-run', icon('play'), 'Start session');
    start.type = 'button';
    start.setAttribute('aria-expanded', String(composerFor === todo.id));
    start.addEventListener('click', () => {
      composerFor = composerFor === todo.id ? null : todo.id;
      composer.prompt = '';
      composer.cwd = '';
      paintSessionsOnly();
      if (composerFor) detailBox.querySelector('.todo-composer textarea')?.focus();
    });
    const link = el('button', 'report-copy', icon('link'), 'Link session');
    link.type = 'button';
    link.addEventListener('click', () => openPicker(todo, link));
    const caption = entries.length
      ? `${duration(activeMs)} active · ${compact.format(tokens)} tokens · last active ${ago(last)}`
      : 'Sessions you start or link appear here.';
    const card = el('section', 'todo-sessions-card',
      el('header', 'todo-sessions-header',
        el('div', 'todo-sessions-title', el('h2', '', 'Sessions', el('span', 'section-count', number.format(items.length))),
          el('p', 'todo-sessions-caption', caption)),
        el('div', 'todo-sessions-actions', link, start)));
    if (composerFor === todo.id) card.append(composerPanel(todo));
    for (const launch of [...todo.launches].reverse()) card.append(launchCard(todo, launch));

    const body = el('div', 'todo-session-list');
    const byDay = new Map();
    const peak = Math.max(0, ...entries.map(entry => entry.tokens.total));
    for (const entry of [...entries].sort((a, b) => b.end - a.end)) {
      if (!byDay.has(entry.day)) byDay.set(entry.day, []);
      byDay.get(entry.day).push(entry);
    }
    for (const [day, dayEntries] of byDay) {
      body.append(el('div', 'todo-session-day', el('span', '', ctx.dayLabel(day)), el('span', 'muted', count(dayEntries.length, 'session'))));
      for (const entry of dayEntries) body.append(sessionItem(todo, entry, peak));
    }
    for (const { ref } of missing) {
      const unlink = button('icon-button', 'Unlink session', 'unlink');
      unlink.addEventListener('click', () => unlinkSession(todo, ref));
      body.append(el('div', 'todo-session-missing', el('span', `row-source harness-${ref.source}`, ctx.harnessLabel(ref.source)),
        el('span', '', 'Session no longer in the local history ', el('code', '', ref.id.slice(0, 13))), unlink));
    }
    if (body.childNodes.length) card.append(body);
    if (hidden.length) card.append(el('p', 'todo-hidden-note', `${count(hidden.length, 'session')} hidden by the agent filter.`));
    if (!items.length && !todo.launches.length && composerFor !== todo.id) {
      card.append(el('div', 'todo-sessions-empty', el('span', 'empty-icon', icon('terminal')),
        el('p', '', 'Start an agent session for this todo, or link sessions you already ran.')));
    }
    if (!items.length) appendSuggestions(card, todo);
    return card;
  }

  function appendSuggestions(card, todo) {
    const suggestions = suggestSessions(todo, combinedSessions(), new Set(), 3);
    if (!suggestions.length) return;
    const list = el('div', 'todo-suggestions', el('p', 'todo-suggest-label', icon('sparkle'), 'Possibly related'));
    for (const entry of suggestions) {
      const add = el('button', 'todo-suggestion', el('span', `row-source harness-${entry.source ?? 'codex'}`, ctx.harnessLabel(entry.source ?? 'codex')),
        el('span', 'todo-suggestion-title', entry.title), el('span', 'todo-suggestion-meta', `${basename(entry.cwd)} · ${ctx.formatDay(entry.day)}`),
        el('span', 'todo-suggestion-add', icon('plus'), 'Link'));
      add.type = 'button';
      add.addEventListener('click', () => linkSession(todo, { source: entry.source ?? 'codex', id: entry.id }).catch(fail));
      list.append(add);
    }
    card.append(list);
  }

  function sessionItem(todo, entry, peak) {
    const row = ctx.sessionRow(entry, peak);
    const ref = { source: entry.source ?? 'codex', id: entry.id };
    const actions = el('div', 'todo-session-actions');
    const unlink = button('todo-session-action', 'Unlink from todo', 'unlink');
    unlink.addEventListener('click', () => unlinkSession(todo, ref));
    actions.append(unlink);
    return el('div', 'todo-session', row, actions);
  }

  function composerPanel(todo) {
    const agents = el('div', 'todo-agent-pick');
    agents.setAttribute('role', 'radiogroup');
    agents.setAttribute('aria-label', 'Agent');
    for (const agent of agentOrder) {
      const input = el('input');
      input.type = 'radio';
      input.name = 'todo-agent';
      input.value = agent;
      input.checked = composer.agent === agent;
      input.addEventListener('change', () => {
        composer.agent = agent;
        store('worklog-todo-agent', agent);
        paintNote();
      });
      agents.append(el('label', `harness-${agent}`, input, el('span', '', ctx.sourceNames[agent])));
    }
    composer.cwd ||= todo.project;
    const folder = folderPicker(composer.cwd, next => {
      composer.cwd = next;
      return true;
    }, { empty: 'Choose a folder…', label: 'Working directory' });
    const prompt = el('textarea', 'todo-prompt');
    prompt.value = composer.prompt || defaultPrompt(todo);
    prompt.setAttribute('aria-label', 'First prompt');
    prompt.addEventListener('input', () => {
      composer.prompt = prompt.value;
      autosize(prompt);
    });
    requestAnimationFrame(() => autosize(prompt));
    const note = el('p', 'todo-composer-note');
    const paintNote = () => {
      note.textContent = composer.agent === 'codex'
        ? 'Worklog links the Codex session by its folder and first prompt once it appears in the logs.'
        : `Worklog gives the ${ctx.sourceNames[composer.agent]} session an ID up front and links it as soon as it appears.`;
    };
    paintNote();
    const go = async (mode, control) => {
      const cwd = composer.cwd || todo.project;
      if (!cwd) {
        toast('Choose a working directory first.');
        folder.querySelector('select').focus();
        return;
      }
      const text = prompt.value.trim();
      if (!text) {
        toast('Write a first prompt for the session.');
        prompt.focus();
        return;
      }
      for (const node of actions.querySelectorAll('button')) node.disabled = true;
      const label = control.lastChild.textContent;
      control.lastChild.textContent = mode === 'ghostty' ? 'Opening…' : 'Preparing…';
      try {
        const { todo: next, command } = await api(`/${todo.id}/launch`, { method: 'POST', body: { agent: composer.agent, cwd, prompt: text, mode } });
        upsert(next);
        composerFor = null;
        composer.prompt = '';
        // A todo without a folder adopts the one its first session runs in.
        if (!next.project) await patch(todo.id, { project: cwd });
        if (mode === 'copy') {
          const copied = await navigator.clipboard.writeText(command).then(() => true, () => false);
          toast(copied ? 'Command copied. Paste it into a terminal to start the session.' : 'Copy the command from the waiting card.');
        } else {
          toast(`${ctx.sourceNames[composer.agent]} is starting in Ghostty.`);
        }
        schedulePoll();
        paintSidebar();
        paintList();
        paintSessionsOnly({ force: true });
      } catch (error) {
        fail(error);
        for (const node of actions.querySelectorAll('button')) node.disabled = false;
        control.lastChild.textContent = label;
      }
    };
    const actions = el('div', 'todo-composer-actions');
    if (ghostty) {
      const open = el('button', 'report-run', icon('terminal'), el('span', '', 'Open in Ghostty'));
      open.type = 'button';
      open.addEventListener('click', () => go('ghostty', open));
      actions.append(open);
    }
    const copy = el('button', ghostty ? 'report-copy' : 'report-run', icon('copy'), el('span', '', 'Copy command'));
    copy.type = 'button';
    copy.addEventListener('click', () => go('copy', copy));
    const cancel = el('button', 'todo-text-button', 'Cancel');
    cancel.type = 'button';
    cancel.addEventListener('click', () => {
      composerFor = null;
      paintSessionsOnly({ force: true });
      detailBox.querySelector('.todo-sessions-actions .report-run')?.focus();
    });
    actions.append(copy, cancel);
    const row = (label, control) => el('div', 'todo-field', el('span', 'todo-field-label', label), control);
    const panel = el('div', 'todo-composer', row('Agent', agents), row('Folder', folder), row('Prompt', prompt), actions, note);
    panel.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !event.target.matches('.todo-folder-input')) {
        event.stopPropagation();
        cancel.click();
      }
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        go(ghostty ? 'ghostty' : 'copy', actions.querySelector('.report-run'));
      }
    });
    return panel;
  }

  function launchCard(todo, launch) {
    const name = ctx.sourceNames[launch.agent];
    const copy = el('button', 'report-copy', icon('copy'), 'Copy command');
    copy.type = 'button';
    copy.addEventListener('click', async () => {
      const copied = await navigator.clipboard.writeText(launch.command).then(() => true, () => false);
      toast(copied ? 'Command copied.' : 'Select the command and press Cmd-C.');
    });
    const dismiss = el('button', 'todo-text-button', 'Dismiss');
    dismiss.type = 'button';
    dismiss.addEventListener('click', async () => {
      try {
        upsert((await api(`/${todo.id}/launches/${launch.id}`, { method: 'DELETE' })).todo);
        schedulePoll();
        repaint();
      } catch (error) {
        fail(error);
      }
    });
    const late = Date.now() - launch.at > 15 * 60_000;
    const command = el('code', 'resume-command', launch.command);
    const details = el('details', 'todo-launch-command', el('summary', '', 'Show command'), command);
    return el('div', `todo-launch${late ? ' is-late' : ''}`,
      el('div', 'todo-launch-line', late ? el('span', 'todo-launch-idle', icon('clock')) : el('span', 'spinner'),
        el('div', 'todo-launch-text',
          el('strong', '', late ? `No ${name} session found yet` : `Waiting for the new ${name} session`),
          el('span', '', `Started ${ctx.time(launch.at)} in ${basename(launch.cwd)}`)),
        el('div', 'todo-launch-actions', copy, dismiss)),
      details);
  }

  const isTyping = node => Boolean(node?.matches?.('input, textarea, select'));

  function paintSessionsOnly({ force = false } = {}) {
    const todo = find(selectedId);
    const card = detailBox?.querySelector('.todo-sessions-card');
    if (!todo || !card) return paintDetail();
    const focused = card.contains(document.activeElement);
    // Background updates never pull a prompt or folder field out from under the cursor.
    if (focused && !force && isTyping(document.activeElement)) return;
    const next = sessionsCard(todo);
    card.replaceWith(next);
    if (focused) next.querySelector('.todo-sessions-actions .report-run')?.focus({ preventScroll: true });
  }

  function paintDetail() {
    if (!detailBox) return;
    closeDependencyMenu?.(false);
    const todo = find(selectedId);
    saveLabel = null;
    detailBox.dataset.id = todo?.id ?? '';
    if (isMap()) {
      detailBox.replaceChildren(...todo ? [todoCard(todo), sessionsCard(todo)] : []);
      mapView.panelChanged();
      return;
    }
    if (!todo) {
      detailBox.replaceChildren(el('section', 'empty todo-detail-empty', el('span', 'empty-icon', icon('todo')),
        el('h2', '', todos.length ? 'Select a todo' : 'Plan the work, then run it'),
        el('p', '', todos.length ? 'Its notes and agent sessions open here.' : 'Add a todo, start a Claude Code, Codex or Pi session from it, and every session stays attached to the task.')));
      return;
    }
    detailBox.replaceChildren(todoCard(todo), sessionsCard(todo));
  }

  // ── Link picker ───────────────────────────────────────────
  let pickerSource;
  let pickerList = [];
  function combinedSessions() {
    const current = sessionIndex();
    if (pickerSource !== current) {
      pickerSource = current;
      pickerList = [...current.keys()].map(summary).sort((a, b) => b.end - a.end);
    }
    return pickerList;
  }

  function openPicker(todo, trigger) {
    const dialog = el('dialog', 'picker');
    dialog.setAttribute('aria-labelledby', 'picker-title');
    const close = button('icon-button', 'Close', 'close');
    close.addEventListener('click', () => dialog.close());
    const heading = el('h2', '', 'Link sessions');
    heading.id = 'picker-title';
    const query = el('input', 'picker-search');
    query.type = 'search';
    query.placeholder = 'Search titles, prompts, folders or IDs…';
    query.setAttribute('aria-label', 'Search sessions');
    const results = el('div', 'picker-results');
    dialog.append(
      el('header', 'picker-header', el('div', '', heading, el('p', 'picker-subtitle', todo.title)), close),
      el('div', 'search picker-search-box', icon('search'), query),
      results);
    const linkedKeys = () => new Set(find(todo.id)?.sessions.map(ref => sessionKey(ref.source, ref.id)) ?? []);

    function pickerRow(entry) {
      const key = sessionKey(entry.source, entry.id);
      const isLinked = linkedKeys().has(key);
      const state = el('span', 'picker-state', isLinked ? icon('check') : icon('plus'), isLinked ? 'Linked' : 'Link');
      const row = el('button', `picker-row${isLinked ? ' is-linked' : ''}`,
        el('span', `row-source harness-${entry.source ?? 'codex'}`, ctx.harnessLabel(entry.source ?? 'codex')),
        el('span', 'picker-row-info', el('span', 'picker-row-title', entry.title),
          el('span', 'picker-row-meta', `${basename(entry.cwd)} · ${ctx.formatDay(entry.day)} ${ctx.time(entry.end)} · ${compact.format(entry.tokens.total)} tokens`)),
        state);
      row.type = 'button';
      row.title = entry.cwd;
      row.setAttribute('aria-pressed', String(isLinked));
      row.addEventListener('click', async () => {
        row.disabled = true;
        const ref = { source: entry.source ?? 'codex', id: entry.id };
        try {
          if (linkedKeys().has(key)) await unlinkSession(find(todo.id), ref, false);
          else await linkSession(find(todo.id), ref);
          row.replaceWith(pickerRow(entry));
          results.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus();
        } catch (error) {
          fail(error);
          row.disabled = false;
        }
      });
      row.dataset.key = key;
      return row;
    }

    function paint() {
      const text = query.value.trim().toLocaleLowerCase();
      const sessions = combinedSessions();
      results.replaceChildren();
      const section = (label, entries) => {
        if (!entries.length) return;
        results.append(el('p', 'picker-label', label), ...entries.map(pickerRow));
      };
      if (!text) {
        const current = find(todo.id) ?? todo;
        const suggestions = suggestSessions(current, sessions, linkedKeys(), 6);
        const shown = new Set(suggestions);
        section('Suggested', suggestions);
        section('Recent', sessions.filter(entry => !shown.has(entry)).slice(0, 60));
      } else {
        section('Results', sessions.filter(entry => [entry.title, entry.preview, entry.cwd, entry.id, ...(entry.promptTexts ?? [])]
          .some(value => value?.toLocaleLowerCase().includes(text))).slice(0, 80));
      }
      if (!results.childNodes.length) results.append(el('p', 'picker-empty', text ? 'No sessions match this search.' : 'No sessions in the local history.'));
    }
    let timer;
    query.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(paint, 80);
    });
    query.addEventListener('keydown', event => {
      // Escape clears a search first and closes the picker when the field is empty.
      if (event.key === 'Escape') {
        event.preventDefault();
        if (query.value) {
          query.value = '';
          paint();
        } else dialog.close();
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        results.querySelector('.picker-row')?.focus();
      }
    });
    results.addEventListener('keydown', event => {
      if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
      const rows = [...results.querySelectorAll('.picker-row')];
      const at = rows.indexOf(document.activeElement);
      event.preventDefault();
      if (event.key === 'ArrowUp' && at <= 0) query.focus();
      else rows[Math.min(rows.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1))]?.focus();
    });
    dialog.addEventListener('click', event => {
      if (event.target === dialog) dialog.close();
    });
    dialog.addEventListener('close', () => {
      dialog.remove();
      trigger?.focus({ preventScroll: true });
    });
    paint();
    document.body.append(dialog);
    dialog.showModal();
    query.focus();
  }

  // ── Session drawer ────────────────────────────────────────
  // The drawer shows which todos a session serves, and a searchable menu links it to another.
  let drawerRefresh = null;

  function drawerSection(entry) {
    const ref = { source: entry.source ?? 'codex', id: entry.id };
    const section = el('section', 'drawer-todos');
    section.setAttribute('aria-label', 'Todo');
    let menu = null;
    const owns = todo => todo.sessions.some(other => other.source === ref.source && other.id === ref.id);

    function todoCard(todo) {
      const meta = [statusLabels[todo.status], todo.project ? basename(todo.project) : null, count(todo.sessions.length, 'session')]
        .filter(Boolean).join(' · ');
      const open = el('button', 'drawer-todo-open', statusMark(todo.status),
        el('span', 'drawer-todo-text',
          el('span', 'drawer-todo-title', priorityBadge(todo.priority), el('span', '', todo.title)),
          el('span', 'drawer-todo-meta', meta)),
        icon('right'));
      open.type = 'button';
      open.title = 'Open this todo';
      open.addEventListener('click', () => {
        ctx.closeDrawer();
        ctx.navigate(todo.id);
      });
      const unlink = button('drawer-todo-unlink', 'Unlink from this todo', 'unlink');
      unlink.addEventListener('click', async () => {
        await unlinkSession(todo, ref);
        paint();
        section.querySelector('.drawer-todos-add')?.focus();
      });
      return el('div', `drawer-todo is-${todo.status}`, open, unlink);
    }

    function closeMenu(focusTrigger = true) {
      if (!menu) return;
      menu.remove();
      menu = null;
      document.removeEventListener('pointerdown', outside, true);
      const trigger = section.querySelector('.drawer-todos-add');
      trigger?.setAttribute('aria-expanded', 'false');
      if (focusTrigger) trigger?.focus();
    }
    function outside(event) {
      if (menu && !menu.contains(event.target) && !event.target.closest?.('.drawer-todos-add')) closeMenu(false);
    }

    async function choose(option) {
      closeMenu(false);
      try {
        let todo = option.todo;
        if (!todo) {
          const { todo: created } = await api('', { method: 'POST', body: { ...parseQuickAdd(option.title), project: entry.cwd?.startsWith('/') ? entry.cwd : '' } });
          todo = upsert(created);
        }
        await linkSession(todo, ref);
        toast(`Linked to “${todo.title}”`);
      } catch (error) {
        fail(error);
      }
      paint();
      section.querySelector('.drawer-todo-open')?.focus();
    }

    function openMenu() {
      if (menu) return closeMenu();
      const input = el('input', 'todo-menu-search');
      input.type = 'text';
      input.placeholder = 'Find a todo or name a new one…';
      input.autocomplete = 'off';
      input.spellcheck = false;
      const listId = 'todo-menu-' + Math.random().toString(36).slice(2);
      // Open todos scroll; the option to create one stays pinned below them.
      const scroller = el('ul', 'todo-menu-list');
      scroller.setAttribute('role', 'group');
      scroller.setAttribute('aria-label', 'Open todos');
      const footer = el('ul', 'todo-menu-footer');
      footer.setAttribute('role', 'group');
      const options = el('div', 'todo-menu-options', scroller, footer);
      options.id = listId;
      options.setAttribute('role', 'listbox');
      options.setAttribute('aria-label', 'Todos');
      input.setAttribute('role', 'combobox');
      input.setAttribute('aria-expanded', 'true');
      input.setAttribute('aria-controls', listId);
      input.setAttribute('aria-autocomplete', 'list');
      menu = el('div', 'todo-menu', el('div', 'todo-menu-search-row', icon('search'), input), options);
      let items = [];
      let active = 0;

      function highlight(index) {
        active = Math.max(0, Math.min(items.length - 1, index));
        for (const [at, item] of items.entries()) item.node.setAttribute('aria-selected', String(at === active));
        const current = items[active]?.node;
        if (current) {
          input.setAttribute('aria-activedescendant', current.id);
          current.scrollIntoView({ block: 'nearest' });
        }
      }

      function paintOptions() {
        const query = input.value.trim().toLocaleLowerCase();
        const order = new Map(todos.map((todo, at) => [todo.id, at]));
        const candidates = todos.filter(todo => todo.status !== 'done' && !owns(todo) && matchesTodo(todo, query))
          .sort((a, b) => (a.status === 'doing' ? 0 : 1) - (b.status === 'doing' ? 0 : 1)
            || priorityRank(a) - priorityRank(b) || order.get(a.id) - order.get(b.id));
        items = candidates.map(todo => ({ todo }));
        const newTitle = input.value.trim() || entry.title;
        items.push({ title: newTitle });
        scroller.replaceChildren();
        footer.replaceChildren();
        if (!candidates.length) scroller.append(el('li', 'todo-menu-empty', query ? 'No open todo matches.' : 'No open todos yet.'));
        for (const [at, item] of items.entries()) {
          const node = item.todo
            ? el('li', 'todo-menu-item', statusMark(item.todo.status),
              el('span', 'todo-menu-title', priorityBadge(item.todo.priority), el('span', '', item.todo.title)),
              item.todo.project ? el('span', 'todo-menu-project', basename(item.todo.project)) : null)
            : el('li', 'todo-menu-item is-create', icon('plus'),
              el('span', 'todo-menu-title', el('span', '', input.value.trim() ? `New todo “${newTitle}”` : 'New todo from this session')));
          node.id = `${listId}-${at}`;
          node.setAttribute('role', 'option');
          node.addEventListener('pointerenter', () => highlight(at));
          node.addEventListener('click', () => choose(item));
          item.node = node;
          (item.todo ? scroller : footer).append(node);
        }
        highlight(0);
      }

      input.addEventListener('input', paintOptions);
      input.addEventListener('keydown', event => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          highlight(active + (event.key === 'ArrowDown' ? 1 : -1));
        } else if (event.key === 'Enter') {
          event.preventDefault();
          if (items[active]) choose(items[active]);
        } else if (event.key === 'Escape') {
          // Close only the menu, not the session drawer around it.
          event.preventDefault();
          event.stopPropagation();
          closeMenu();
        } else if (event.key === 'Tab') closeMenu(false);
      });
      section.append(menu);
      section.querySelector('.drawer-todos-add')?.setAttribute('aria-expanded', 'true');
      document.addEventListener('pointerdown', outside, true);
      paintOptions();
      input.focus();
    }

    function paint() {
      if (menu) return;
      const owners = todos.filter(owns);
      const add = el('button', 'copy-command drawer-todos-add', icon(owners.length ? 'link' : 'plus'), owners.length ? 'Link another' : 'Add to todo');
      add.type = 'button';
      add.setAttribute('aria-haspopup', 'listbox');
      add.setAttribute('aria-expanded', 'false');
      add.addEventListener('click', openMenu);
      section.replaceChildren(
        el('div', 'drawer-todos-head', el('h3', '', 'Todo'), add),
        owners.length
          ? el('div', 'drawer-todo-list', ...owners.map(todoCard))
          : el('p', 'drawer-todos-empty', 'Not part of a todo yet. Add it to keep this session with the task it served.'));
    }

    drawerRefresh = () => {
      if (section.isConnected) paint();
      else drawerRefresh = null;
    };
    if (loaded) paint();
    return section;
  }

  // ── Main render ───────────────────────────────────────────
  function planHeading() {
    const eyebrow = label => el('p', 'eyebrow', el('strong', '', 'Todos'), label);
    const group = findGroup(list.group);
    if (!group) {
      list = { kind: 'open' };
      return heading();
    }
    const today = ctx.today();
    const scope = todos.filter(todo => todo.group === group.id);
    const open = scope.filter(todo => todo.status !== 'done').length;
    const title = el('h1', '', groupLabel(group, today));
    title.tabIndex = -1;
    const lead = el('div', 'todo-heading-title', eyebrow(' · Group'), title);
    if (group.date) lead.append(el('p', `todo-heading-date${isPastGroup(group, today) && open ? ' is-overdue' : ''}`, longDayName(group.date)));
    const actions = el('div', 'todo-heading-actions');
    if (isPastGroup(group, today) && open) {
      const carry = el('button', 'report-run', icon('right'), 'Move unfinished to today');
      carry.type = 'button';
      carry.addEventListener('click', () => carryOver(group.id));
      actions.append(carry);
    }
    const show = el('button', 'report-copy', icon('map'), 'Show on map');
    show.type = 'button';
    show.addEventListener('click', () => {
      mapView.focusGroup(group.id);
      setList({ kind: 'map' });
    });
    actions.append(show);
    const done = scope.length - open;
    const doing = scope.filter(todo => todo.status === 'doing').length;
    const stats = el('p', 'todo-heading-stats', [`${number.format(doing)} in progress`, `${number.format(open - doing)} to do`, `${number.format(done)} done`].join(' · '));
    const glyph = el('span', 'project-glyph group-glyph', icon('frame'));
    return el('section', 'todo-heading', glyph, lead, el('div', 'todo-heading-side', stats, actions));
  }

  function heading() {
    if (list.kind === 'group') return planHeading();
    const scope = todos.filter(todo => list.kind !== 'project' || todo.project === list.project);
    const doing = scope.filter(todo => todo.status === 'doing').length;
    const open = scope.filter(todo => todo.status === 'todo').length;
    const done = scope.filter(todo => todo.status === 'done').length;
    const title = el('h1', '', list.kind === 'project' ? basename(list.project) : listNames[list.kind]);
    title.tabIndex = -1;
    const parts = list.kind === 'done' ? [count(done, 'todo') + ' done'] : [`${number.format(doing)} in progress`, `${number.format(open)} to do`];
    if (list.kind === 'project') parts.push(`${number.format(done)} done`);
    const urgent = scope.filter(todo => todo.status !== 'done' && todo.priority === 0).length;
    if (urgent && list.kind !== 'done') parts.unshift(`${number.format(urgent)} P0`);
    const summaryLine = el('p', 'todo-heading-stats', parts.join(' · '));
    const lead = el('div', 'todo-heading-title', el('p', 'eyebrow', el('strong', '', 'Todos'), list.kind === 'project' ? ' · Project' : ' · By status'), title);
    if (list.kind === 'project' && list.project) lead.append(el('code', 'project-path', list.project));
    const glyph = list.kind === 'project' ? el('span', `project-glyph tone-${ctx.tone(list.project) ?? 'none'}`, icon('folder')) : null;
    return el('section', 'todo-heading', glyph, lead, summaryLine);
  }

  function render() {
    paintSidebar();
    if (!loaded) {
      return [loadError
        ? el('section', 'empty', el('span', 'empty-icon', icon('todo')), el('h1', '', 'Todos are unavailable'), el('p', '', loadError))
        : el('div', 'loading', el('span', 'spinner'), 'Loading todos…')];
    }
    if (list.kind === 'group' && !findGroup(list.group)) list = { kind: 'open' };
    rowIndex = byIdOf(todos);
    if (isMap()) return renderMap();
    const ids = visibleIds();
    if (!find(selectedId) || !ids.includes(selectedId)) selectedId = ids[0] ?? null;
    ctx.setHash(hash());
    // A full render (new history, agent filter) keeps the field being edited and its cursor.
    const active = document.activeElement;
    const keepDetail = detailBox?.isConnected && selectedId && detailBox.dataset.id === selectedId && detailBox.contains(active);
    focusState = active && (keepDetail || quickAdd.form.contains(active) || listBox?.contains(active)) ? {
      node: active, start: active.selectionStart, end: active.selectionEnd, rowId: active.closest?.('.todo-row')?.dataset.id,
    } : null;
    listBox = el('div', 'todo-list-body');
    listBox.addEventListener('keydown', onListKey);
    paintList();
    const shortcuts = el('p', 'todo-shortcuts', el('kbd', '', '↑↓'), ' select ', el('kbd', '', 'X'), ' done ',
      el('kbd', '', 'S'), ' in progress ', el('kbd', '', '0–2'), ' priority ', el('kbd', '', '⌥↑↓'), ' reorder ', el('kbd', '', '⌫'), ' delete');
    const listCard = el('section', 'todo-list-card', quickAdd.form, listBox, shortcuts);
    listCard.setAttribute('aria-label', 'Todos');
    if (keepDetail) paintSessionsOnly();
    else {
      detailBox = el('div', 'todo-detail');
      detailBox.setAttribute('aria-label', 'Todo details');
      paintDetail();
    }
    headingBox = heading();
    return [headingBox, el('div', 'todo-layout', listCard, detailBox)];
  }

  function renderMap() {
    if (selectedId && !find(selectedId)) selectedId = null;
    ctx.setHash(hash());
    const active = document.activeElement;
    const keepDetail = detailBox?.isConnected && selectedId && detailBox.dataset.id === selectedId && detailBox.contains(active);
    focusState = active && (keepDetail || quickAdd.form.contains(active)) ? {
      node: active, start: active.selectionStart, end: active.selectionEnd,
    } : null;
    if (keepDetail) paintSessionsOnly();
    else {
      detailBox = el('div', 'todo-detail');
      detailBox.setAttribute('aria-label', 'Todo details');
    }
    // The canvas needs the height more than a heading, so the map has none.
    headingBox = null;
    const map = mapView.render({ addForm: quickAdd.form, detailBox });
    if (!keepDetail) paintDetail();
    return [map];
  }

  document.addEventListener('keydown', event => {
    if (!ctx.isActive() || event.metaKey || event.ctrlKey || event.altKey || document.querySelector('dialog[open]')) return;
    if (event.target.closest?.('input, textarea, select, [contenteditable]')) return;
    if (event.key.toLowerCase() === 'n' && !event.shiftKey) {
      event.preventDefault();
      quickAdd.input.focus();
    }
  });

  function afterRender() {
    if (isMap()) mapView.afterRender();
    const state = focusState;
    focusState = null;
    if (!state) return;
    if (state.rowId) return focusRowOf(state.rowId);
    if (!state.node.isConnected) return;
    state.node.focus({ preventScroll: true });
    if (state.start != null) state.node.setSelectionRange?.(state.start, state.end);
  }

  const mapView = createTodoMap({
    el, icon, button, number, count, basename, tone: ctx.tone, today: ctx.today,
    todos: () => todos, groups: () => groups, find, findGroup, lingering,
    selectedId: () => selectedId, select, deselect, openTodo, query: ctx.query,
    setStatus, setPriority, remove, create, addBlocker, removeBlocker,
    saveLayout, layoutSnapshot, createGroup, updateGroup, removeGroup, carryOver,
    openGroupList: id => setList({ kind: 'group', group: id }),
    toast, fail, rowMeta, priorityBadge, statusMark,
    focusTitle: () => detailBox?.querySelector('.todo-title-input')?.focus(),
  });

  return {
    load,
    render,
    afterRender,
    paintSidebar,
    drawerSection,
    isEditing: () => drafts.size > 0 || mapView.isBusy(),
    isMap,
    hash,
    // Opens #todo/<id>, #plan, #plan/<id> or #plan/group/<id>. An unknown ID keeps the current list.
    route(fragment = '') {
      const [kind, first, second] = fragment.split('/');
      const target = kind === 'plan'
        ? first === 'group' && second ? { list: { kind: 'group', group: second } } : { list: { kind: 'map' }, id: first }
        : { id: first };
      if (!loaded) pendingRoute = target;
      else applyRoute(target);
    },
    onQuery() {
      if (!ctx.isActive()) return;
      paintList();
      if (isMap()) return;
      const ids = visibleIds();
      if (selectedId && !ids.includes(selectedId) && ids[0]) select(ids[0]);
    },
    selectedId: () => selectedId,
    todo: id => todos.find(todo => todo.id === id) ?? null,
    // Open todos first, so a chip names the work still in progress.
    todosFor(entry) {
      const source = entry.source ?? 'codex';
      return todos.filter(todo => todo.sessions.some(ref => ref.source === source && ref.id === entry.id))
        .sort((a, b) => (a.status === 'done') - (b.status === 'done'));
    },
    hasGhostty: () => ghostty,
  };
}
