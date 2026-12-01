// The By todo map: todos as nodes on a canvas, dependencies as edges and groups as frames.
// Positions live on the todos. The todo view owns the data and the details panel.
import {
  byIdOf, createsCycle, dayGroup, dayName, FRAME, groupLabel, isPastGroup, layoutBlock, matchesTodo, NODE,
  openBlockers, parseQuickAdd, placeTodos, priorityRank, relativeDay, shiftDay, statusLabels, tidyLayout, todoCounts,
} from './todo-model.js';

const ZOOM = { min: 0.4, max: 1.6 };
const SVG = 'http://www.w3.org/2000/svg';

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

function svgNode(tag, className) {
  const node = document.createElementNS(SVG, tag);
  if (className) node.setAttribute('class', className);
  return node;
}

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const touches = (a, b, margin = 0) => a.x < b.x + b.w + margin && a.x + a.w + margin > b.x
  && a.y < b.y + b.h + margin && a.y + a.h + margin > b.y;
const contains = (rect, point) => point.x >= rect.x && point.x <= rect.x + rect.w && point.y >= rect.y && point.y <= rect.y + rect.h;

function boundsOf(rects) {
  if (!rects.length) return null;
  const x = Math.min(...rects.map(rect => rect.x));
  const y = Math.min(...rects.map(rect => rect.y));
  return { x, y, w: Math.max(...rects.map(rect => rect.x + rect.w)) - x, h: Math.max(...rects.map(rect => rect.y + rect.h)) - y };
}

// A curve leaving the blocker's right side and entering the dependent's left side.
function curve(from, to) {
  // A backward edge bends gently instead of looping out past both todos.
  const gap = to.x - from.x;
  const dx = gap >= 0 ? Math.max(40, gap * 0.5) : clamp(Math.abs(to.y - from.y) / 3, 48, 120);
  return {
    d: `M${from.x} ${from.y} C${from.x + dx} ${from.y} ${to.x - 6 - dx} ${to.y} ${to.x - 6} ${to.y}`,
    head: `M${to.x - 9} ${to.y - 5} L${to.x} ${to.y} L${to.x - 9} ${to.y + 5} Z`,
    mid: { x: (from.x + 3 * (from.x + dx) + 3 * (to.x - 6 - dx) + to.x - 6) / 8, y: (from.y + to.y) / 2 },
  };
}
const outPort = rect => ({ x: rect.x + rect.w, y: rect.y + rect.h / 2 });
const inPort = rect => ({ x: rect.x, y: rect.y + rect.h / 2 });

export function createTodoMap(host) {
  const { el, icon, button, count } = host;
  let view = stored('worklog-map-view', null, value => value && [value.x, value.y, value.k].every(Number.isFinite));
  let fitPending = !view;
  view ??= { x: 48, y: 88, k: 1 };
  view.k = clamp(view.k, ZOOM.min, ZOOM.max);
  let showDone = stored('worklog-map-done', false, value => typeof value === 'boolean');
  let selection = new Set();
  let selectedEdge = null;
  let focusId = null;
  let root = null;
  let world;
  let frameLayer;
  let svg;
  let nodeLayer;
  let panel;
  let panelTitle;
  let panelBody;
  let marquee;
  let edgeRemove;
  let zoomLabel;
  let doneToggle;
  let emptyNote;
  let stats;
  let addForm = null;
  let detailBox = null;
  const sizes = new Map();
  let frames = new Map();
  let frameNodes = new Map();
  const edgeMids = new Map();
  let drag = null;
  let editor = null;
  let menu = null;
  let renaming = false;
  let spaceHeld = false;
  let suppressClick = false;
  let dirty = false;
  let pendingGroup = null;
  let restoreFocus = null;
  let frameRequest = 0;
  let viewTimer;
  let glideTimer;
  let edgeTimer;
  let placeBlockedUntil = 0;

  // ── Model ────────────────────────────────────────────────
  const isShown = todo => todo.status !== 'done' || showDone || host.lingering.has(todo.id);
  const visibleTodos = () => host.todos().filter(isShown);
  const nodeOf = id => id ? nodeLayer?.querySelector(`.map-node[data-id="${CSS.escape(id)}"]`) : null;
  const panelOpen = () => Boolean(panel && !panel.hidden);
  // Canvas width the details panel covers, including its margins.
  const panelSpace = () => panelOpen() ? panel.offsetWidth + 24 : 0;
  const size = id => sizes.get(id) ?? NODE;

  function rectOf(todo) {
    const at = drag?.positions?.get(todo.id) ?? todo.place;
    if (!at) return null;
    const { w, h } = size(todo.id);
    return { x: at.x, y: at.y, w, h };
  }

  function readingOrder(todos) {
    return [...todos].sort((a, b) => (a.place ? 0 : 1) - (b.place ? 0 : 1)
      || Math.round((a.place?.y ?? 0) / 40) - Math.round((b.place?.y ?? 0) / 40) || (a.place?.x ?? 0) - (b.place?.x ?? 0));
  }

  // Priority first, then the manual order of the lists.
  function preferred(ids) {
    const index = new Map(host.todos().map((todo, at) => [todo.id, at]));
    return [...ids].sort((a, b) => priorityRank(host.find(a)) - priorityRank(host.find(b)) || index.get(a) - index.get(b));
  }

  // A group shows an empty frame while it has no todos at all and its day has not passed. During a
  // drag that takes out every member, its frame stays so the todos can go back.
  function showsEmpty(group, exclude) {
    const members = host.todos().filter(todo => todo.group === group.id);
    if (members.length && !(exclude && members.every(todo => exclude.has(todo.id)))) return false;
    return !isPastGroup(group, host.today()) || Boolean(exclude && members.length);
  }

  // The rectangle a resized frame keeps, following a drag of its header or edge.
  function chosenRect(group) {
    if (drag?.type === 'resize' && drag.gid === group.id) return drag.rect;
    const place = drag?.type === 'group' && drag.gid === group.id ? drag.groupPlace : group.place;
    return place && group.size ? { x: place.x, y: place.y, w: group.size.w, h: group.size.h } : null;
  }

  // The frame around a group's todos. A frame the person resized keeps that rectangle and stretches
  // only while todos reach past it.
  function computeFrames({ exclude = null } = {}) {
    const result = new Map();
    const shown = visibleTodos();
    for (const group of host.groups()) {
      const members = shown.filter(todo => todo.group === group.id && !exclude?.has(todo.id)).map(rectOf).filter(Boolean);
      const chosen = chosenRect(group);
      if (members.length) {
        const box = boundsOf(members);
        const fitted = { x: box.x - FRAME.pad, y: box.y - FRAME.head, w: Math.max(FRAME.minW, box.w + FRAME.pad * 2), h: box.h + FRAME.head + FRAME.pad };
        result.set(group.id, { id: group.id, ...chosen ? boundsOf([fitted, chosen]) : fitted, empty: false });
        continue;
      }
      const place = drag?.type === 'group' && drag.gid === group.id ? drag.groupPlace : group.place;
      if (place && showsEmpty(group, exclude)) {
        result.set(group.id, { id: group.id, ...chosen ?? { x: place.x, y: place.y, w: FRAME.minW, h: FRAME.minH }, empty: true });
      }
    }
    return result;
  }


  // The smallest frame under the point.
  function frameAt(candidates, point) {
    let best = null;
    for (const frame of candidates.values()) {
      if (contains(frame, point) && (!best || frame.w * frame.h < best.w * best.h)) best = frame;
    }
    return best;
  }

  // A free spot near the middle of the visible canvas.
  function freeSpot(w = NODE.w, h = NODE.h) {
    let centre = { x: 0, y: 0 };
    const bounds = root?.isConnected ? root.getBoundingClientRect() : null;
    if (bounds?.width) centre = toWorld(bounds.left + (bounds.width - panelSpace()) / 2, bounds.top + bounds.height / 2);
    const rects = [...visibleTodos().map(rectOf).filter(Boolean), ...frames.values()];
    const rect = { x: Math.round(centre.x - w / 2), y: Math.round(centre.y - h / 2), w, h };
    for (let tries = 0; tries < 300 && rects.some(other => touches(rect, other, 16)); tries++) rect.y += 24;
    return { x: rect.x, y: rect.y };
  }

  function applyLocal(changes) {
    for (const [id, change] of Object.entries(changes.todos ?? {})) {
      const todo = host.find(id);
      if (!todo) continue;
      if ('place' in change) todo.place = change.place;
      if ('group' in change) todo.group = change.group;
    }
    for (const [id, change] of Object.entries(changes.groups ?? {})) {
      const group = host.findGroup(id);
      if (!group) continue;
      if ('place' in change) group.place = change.place;
      if ('size' in change) group.size = change.size;
    }
  }

  // Positions for `ids` laid out as blocks, shifted to `origin`.
  function tidyChanges(ids, groups, origin = { x: 0, y: 0 }) {
    const byId = byIdOf(host.todos());
    const layout = tidyLayout({ ids: preferred(ids), byId, groups, size });
    const shift = at => ({ x: Math.round(at.x + origin.x), y: Math.round(at.y + origin.y) });
    return {
      todos: Object.fromEntries([...layout.todos].map(([id, at]) => [id, { place: shift(at) }])),
      // Tidy fits each frame to its todos again.
      groups: Object.fromEntries([...layout.groups].map(([id, at]) => [id, { place: shift(at), size: null }])),
    };
  }

  // Gives every visible todo and empty frame a position, without moving what is already placed.
  function ensurePlaced() {
    // After a failed save, stop retrying on every paint for a while.
    if (Date.now() < placeBlockedUntil) return;
    const shown = visibleTodos();
    const missing = shown.filter(todo => !todo.place);
    let changes = { todos: {}, groups: {} };
    if (missing.length && missing.length === shown.length) {
      const arrange = host.groups().filter(group => shown.some(todo => todo.group === group.id) || showsEmpty(group));
      changes = tidyChanges(missing.map(todo => todo.id), arrange);
      fitPending = true;
    } else if (missing.length) {
      const placed = new Map(shown.filter(todo => todo.place).map(todo => [todo.id, rectOf(todo)]));
      const origins = new Map(host.groups().filter(group => group.place).map(group => [group.id, group.place]));
      for (const [id, at] of placeTodos(preferred(missing.map(todo => todo.id)), byIdOf(host.todos()), placed, origins)) {
        changes.todos[id] = { place: at };
      }
    }
    applyLocal(changes);
    for (const group of host.groups()) {
      if (group.place || changes.groups[group.id] || !showsEmpty(group)) continue;
      changes.groups[group.id] = { place: freeSpot(FRAME.minW, FRAME.minH) };
      applyLocal({ groups: { [group.id]: changes.groups[group.id] } });
    }
    if (Object.keys(changes.todos).length || Object.keys(changes.groups).length) {
      host.saveLayout(changes).then(saved => {
        if (!saved) placeBlockedUntil = Date.now() + 30_000;
      });
    }
  }

  // ── View ─────────────────────────────────────────────────
  function toWorld(clientX, clientY) {
    const bounds = root.getBoundingClientRect();
    return { x: (clientX - bounds.left - view.x) / view.k, y: (clientY - bounds.top - view.y) / view.k };
  }

  function applyView() {
    if (!world) return;
    world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.k})`;
    if (zoomLabel) zoomLabel.textContent = Math.round(view.k * 100) + '%';
    root.style.setProperty('--map-zoom', String(view.k));
    clearTimeout(viewTimer);
    viewTimer = setTimeout(() => store('worklog-map-view', view), 300);
  }

  function glide() {
    if (!root) return;
    root.classList.add('is-gliding');
    clearTimeout(glideTimer);
    glideTimer = setTimeout(() => root?.classList.remove('is-gliding'), 260);
  }

  function zoomAt(clientX, clientY, k) {
    const bounds = root.getBoundingClientRect();
    const next = clamp(k, ZOOM.min, ZOOM.max);
    const px = clientX - bounds.left;
    const py = clientY - bounds.top;
    view = { k: next, x: px - (px - view.x) * next / view.k, y: py - (py - view.y) * next / view.k };
    applyView();
  }

  function zoomBy(factor) {
    const bounds = root.getBoundingClientRect();
    glide();
    zoomAt(bounds.left + (bounds.width - panelSpace()) / 2, bounds.top + bounds.height / 2, view.k * factor);
  }

  function allRects() {
    return [...visibleTodos().map(rectOf).filter(Boolean), ...frames.values()];
  }

  function fit(rects = allRects(), { maxZoom = 1 } = {}) {
    if (!root?.isConnected) {
      fitPending = true;
      return;
    }
    const bounds = root.getBoundingClientRect();
    const box = boundsOf(rects);
    if (!box) {
      view = { x: 48, y: 88, k: 1 };
      applyView();
      return;
    }
    const left = 40;
    const top = 84;
    const w = Math.max(120, bounds.width - left - 40 - panelSpace());
    const h = Math.max(120, bounds.height - top - 56);
    const k = clamp(Math.min(w / box.w, h / box.h), ZOOM.min, maxZoom);
    view = { k, x: left + (w - box.w * k) / 2 - box.x * k, y: top + (h - box.h * k) / 2 - box.y * k };
    glide();
    applyView();
  }

  function fitSelection() {
    const rects = [...selection].map(id => host.find(id)).filter(Boolean).map(rectOf).filter(Boolean);
    fit(rects.length ? rects : allRects());
  }

  function fitGroup(id) {
    const frame = frames.get(id);
    if (frame) fit([frame]);
  }

  // Pans just enough to show the node beside the details panel.
  function ensureVisible(id, { centre = false } = {}) {
    const todo = host.find(id);
    const rect = todo && rectOf(todo);
    if (!rect || !root?.isConnected) return;
    const bounds = root.getBoundingClientRect();
    const right = bounds.width - panelSpace();
    const sx = rect.x * view.k + view.x;
    const sy = rect.y * view.k + view.y;
    const sw = rect.w * view.k;
    const sh = rect.h * view.k;
    let dx = 0;
    let dy = 0;
    if (centre) {
      dx = right / 2 - (sx + sw / 2);
      dy = bounds.height / 2 - (sy + sh / 2);
    } else {
      if (sx < 24) dx = 24 - sx;
      else if (sx + sw > right - 24) dx = Math.max(24 - sx, right - 24 - sx - sw);
      if (sy < 72) dy = 72 - sy;
      else if (sy + sh > bounds.height - 48) dy = Math.max(72 - sy, bounds.height - 48 - sy - sh);
    }
    if (!dx && !dy) return;
    view = { ...view, x: view.x + dx, y: view.y + dy };
    glide();
    applyView();
  }

  function sizeRoot() {
    if (!root?.isConnected) return;
    const top = root.getBoundingClientRect().top + window.scrollY;
    root.style.height = Math.max(440, window.innerHeight - top - 20) + 'px';
  }
  window.addEventListener('resize', () => {
    if (root?.isConnected) sizeRoot();
  });

  // ── Painting ─────────────────────────────────────────────
  function nodeEl(todo, byId, dependents, query) {
    const blockers = todo.status === 'done' ? [] : openBlockers(todo, byId);
    const blocks = dependents.get(todo.id) ?? [];
    const dim = query && !matchesTodo(todo, query);
    const group = todo.group ? host.findGroup(todo.group) : null;
    const tone = todo.project ? ` tone-${host.tone(todo.project) ?? 'none'}` : '';
    const node = el('div', `map-node is-${todo.status}${blockers.length ? ' is-blocked' : ''}${selection.has(todo.id) ? ' is-selected' : ''}${dim ? ' is-dimmed' : ''}${todo.place ? '' : ' is-unplaced'}${tone}`);
    node.dataset.id = todo.id;
    if (todo.place) {
      node.style.left = todo.place.x + 'px';
      node.style.top = todo.place.y + 'px';
    }
    const check = el('button', `todo-check is-${todo.status}`, icon('check'));
    check.type = 'button';
    check.tabIndex = -1;
    const checkLabel = todo.status === 'done' ? 'Mark as not done' : 'Mark as done';
    check.setAttribute('aria-label', checkLabel);
    check.title = checkLabel;
    check.addEventListener('click', () => host.setStatus(todo.id, todo.status === 'done' ? 'todo' : 'done'));
    const title = el('span', 'map-node-title', host.priorityBadge(todo.priority), el('span', 'map-node-text', todo.title));
    const meta = host.rowMeta(todo, { project: true, group: false });
    // On a card the blocker gets a line of its own, so the project name stays readable.
    const blocked = meta?.querySelector('.todo-row-blocked');
    if (blocked) blocked.remove();
    const main = el('button', 'map-node-main', title, meta?.childNodes.length ? meta : null, blocked ? el('span', 'map-node-blocked', blocked) : null);
    main.type = 'button';
    main.tabIndex = todo.id === focusId ? 0 : -1;
    if (todo.id === host.selectedId()) main.setAttribute('aria-current', 'true');
    const titles = list => list.map(other => `“${other.title}”`).join(', ');
    main.setAttribute('aria-label', [todo.title, todo.priority == null ? null : 'P' + todo.priority, statusLabels[todo.status],
      blockers.length ? 'blocked by ' + titles(blockers) : null, blocks.length ? 'blocks ' + titles(blocks) : null,
      group ? 'in ' + groupLabel(group, host.today()) : null].filter(Boolean).join(', '));
    main.addEventListener('click', event => onNodeClick(event, todo.id));
    const port = el('span', 'map-port');
    port.title = 'Drag onto a todo this one blocks, or onto empty space to add one';
    port.setAttribute('aria-hidden', 'true');
    node.append(check, main, port);
    return node;
  }

  function paintNodes() {
    const all = host.todos();
    const byId = byIdOf(all);
    const dependents = new Map();
    for (const todo of all) for (const other of todo.dependsOn ?? []) {
      if (!dependents.has(other)) dependents.set(other, []);
      dependents.get(other).push(todo);
    }
    const shown = readingOrder(visibleTodos());
    const ids = new Set(shown.map(todo => todo.id));
    for (const id of selection) if (!ids.has(id)) selection.delete(id);
    const primary = host.selectedId();
    if (primary && ids.has(primary) && selection.size <= 1) selection = new Set([primary]);
    if (!focusId || !ids.has(focusId)) focusId = primary && ids.has(primary) ? primary : shown[0]?.id ?? null;
    const query = host.query();
    nodeLayer.replaceChildren(...shown.map(todo => nodeEl(todo, byId, dependents, query)));
  }

  function measure() {
    for (const node of nodeLayer.children) {
      sizes.set(node.dataset.id, { w: node.offsetWidth || NODE.w, h: node.offsetHeight || NODE.h });
    }
  }

  function positionNodes() {
    for (const node of nodeLayer.children) {
      const todo = host.find(node.dataset.id);
      const at = drag?.positions?.get(node.dataset.id) ?? todo?.place;
      if (!at) continue;
      node.style.left = at.x + 'px';
      node.style.top = at.y + 'px';
      node.classList.remove('is-unplaced');
    }
  }

  function frameEl(group, tally, today) {
    const past = isPastGroup(group, today);
    const label = groupLabel(group, today);
    const node = el('div', `map-group${past && tally.open ? ' is-overdue' : ''}${tally.total ? '' : ' is-empty'}`);
    node.dataset.id = group.id;
    const name = el('span', 'map-group-label', label);
    name.title = 'Double-click to rename. Drag the header to move the group.';
    name.addEventListener('dblclick', event => {
      event.stopPropagation();
      renameGroup(group.id);
    });
    const day = group.date ? dayName(group.date) : '';
    const chip = day && day !== label ? el('span', 'map-group-date', day) : null;
    const progress = tally.total ? el('span', 'map-group-progress', `${tally.done}/${tally.total}`) : null;
    if (progress) progress.title = `${tally.done} of ${tally.total} done`;
    const head = el('div', 'map-group-head', icon('frame'), name, chip, progress);
    if (past && tally.open) {
      const carry = el('button', 'map-group-carry', 'Move unfinished to today');
      carry.type = 'button';
      carry.addEventListener('click', () => host.carryOver(group.id));
      head.append(carry);
    }
    const more = button('map-group-more', `Options for ${label}`, 'more');
    more.setAttribute('aria-haspopup', 'menu');
    more.addEventListener('click', () => frameMenu(group.id, more));
    head.append(more);
    node.append(head);
    if (!tally.total) node.append(el('p', 'map-group-empty', 'Drag todos here, or double-click to add one.'));
    for (const edge of ['e', 's', 'se']) {
      const handle = el('span', `map-group-resize is-${edge}`);
      handle.dataset.edge = edge;
      handle.title = group.size ? 'Drag to resize. Double-click to fit the frame to its todos.' : 'Drag to resize';
      handle.setAttribute('aria-hidden', 'true');
      node.append(handle);
    }
    return node;
  }

  function buildFrames() {
    const today = host.today();
    const counts = todoCounts(host.todos());
    frameNodes = new Map();
    frameLayer.replaceChildren(...host.groups().map(group => {
      const node = frameEl(group, counts.groups.get(group.id) ?? { open: 0, done: 0, total: 0 }, today);
      frameNodes.set(group.id, node);
      return node;
    }));
  }

  function drawEdges() {
    const shown = visibleTodos();
    const rects = new Map(shown.map(todo => [todo.id, rectOf(todo)]).filter(([, rect]) => rect));
    const items = [];
    edgeMids.clear();
    for (const todo of shown) {
      const target = rects.get(todo.id);
      if (!target) continue;
      for (const from of todo.dependsOn ?? []) {
        const source = rects.get(from);
        if (!source) continue;
        const blocker = host.find(from);
        const key = from + '>' + todo.id;
        const path = curve(outPort(source), inPort(target));
        edgeMids.set(key, path.mid);
        const active = selection.has(from) || selection.has(todo.id);
        const group = svgNode('g', `map-edge ${blocker.status === 'done' ? 'is-met' : 'is-open'}${active ? ' is-active' : ''}${selectedEdge === key ? ' is-selected' : ''}`);
        group.dataset.key = key;
        for (const [className, d] of [['map-edge-hit', path.d], ['map-edge-line', path.d], ['map-edge-head', path.head]]) {
          const line = svgNode('path', className);
          line.setAttribute('d', d);
          group.append(line);
        }
        items.push(group);
      }
    }
    const draft = drag?.type === 'connect' ? drag.draft : null;
    svg.replaceChildren(...items, ...draft ? [draft] : []);
    const box = boundsOf([...rects.values(), ...frames.values()]) ?? { x: 0, y: 0, w: 1, h: 1 };
    const margin = 400;
    svg.setAttribute('viewBox', `${box.x - margin} ${box.y - margin} ${box.w + margin * 2} ${box.h + margin * 2}`);
    Object.assign(svg.style, { left: box.x - margin + 'px', top: box.y - margin + 'px', width: box.w + margin * 2 + 'px', height: box.h + margin * 2 + 'px' });
  }

  // While todos are dragged, frames show what a drop would do: their own group keeps its outline and
  // other groups are drawn without them.
  function drawOverlay() {
    frames = drag?.type === 'node' && drag.frames ? drag.frames : computeFrames();
    for (const [id, node] of frameNodes) {
      const frame = frames.get(id);
      node.hidden = !frame;
      if (!frame) continue;
      Object.assign(node.style, { left: frame.x + 'px', top: frame.y + 'px', width: frame.w + 'px', height: frame.h + 'px' });
      node.classList.toggle('is-drop-target', drag?.type === 'node' && drag.target?.id === id);
    }
    drawEdges();
  }

  function scheduleOverlay() {
    cancelAnimationFrame(frameRequest);
    frameRequest = requestAnimationFrame(() => {
      positionNodes();
      drawOverlay();
    });
  }

  function paintSelection() {
    if (!nodeLayer) return;
    const primary = host.selectedId();
    for (const node of nodeLayer.children) {
      const id = node.dataset.id;
      node.classList.toggle('is-selected', selection.has(id));
      const main = node.querySelector('.map-node-main');
      main.tabIndex = id === focusId ? 0 : -1;
      if (id === primary) main.setAttribute('aria-current', 'true');
      else main.removeAttribute('aria-current');
    }
    for (const edge of svg.querySelectorAll('.map-edge')) {
      const [from, to] = edge.dataset.key.split('>');
      edge.classList.toggle('is-active', selection.has(from) || selection.has(to));
      edge.classList.toggle('is-selected', edge.dataset.key === selectedEdge);
    }
    root.classList.toggle('has-selection', selection.size > 0 || Boolean(selectedEdge));
  }

  function multiSummary() {
    const items = [...selection].map(id => host.find(id)).filter(Boolean);
    const actions = el('div', 'map-multi-actions');
    const action = (label, glyph, run, primary = false) => {
      const control = el('button', primary ? 'report-run' : 'report-copy', icon(glyph), label);
      control.type = 'button';
      control.addEventListener('click', () => run(control));
      actions.append(control);
    };
    action('Group', 'frame', control => groupMenu(control), true);
    action('Tidy', 'tidy', () => tidy());
    if (items.some(todo => todo.group)) action('Remove from group', 'close', () => ungroupSelection());
    const list = el('ul', 'map-multi-list', ...items.map(todo => el('li', '', host.statusMark(todo.status), el('span', '', todo.title))));
    return el('section', 'map-multi', el('h2', '', count(items.length, 'todo') + ' selected'),
      el('p', 'map-multi-hint', 'Drag any of them to move them together. ⌘G groups them, ⇧2 zooms to them.'), actions, list);
  }

  function paintPanel() {
    if (!panel) return;
    const id = host.selectedId();
    if (selection.size > 1) {
      panelTitle.textContent = 'Selection';
      panelBody.replaceChildren(multiSummary());
      panel.hidden = false;
    } else if (id && detailBox) {
      panelTitle.textContent = 'Todo';
      if (panelBody.firstElementChild !== detailBox || panelBody.children.length > 1) panelBody.replaceChildren(detailBox);
      panel.hidden = false;
    } else {
      panel.hidden = true;
    }
    root.classList.toggle('has-panel', !panel.hidden);
  }

  function paintChrome() {
    if (!root) return;
    doneToggle?.setAttribute('aria-pressed', String(showDone));
    const counts = todoCounts(host.todos());
    stats.textContent = [`${counts.ready} ready`, `${counts.blocked} blocked`, `${counts.doing} in progress`].join(' · ');
    stats.title = 'Open todos on the map';
    const nothing = !nodeLayer.children.length && !frames.size;
    emptyNote.hidden = !nothing;
    if (nothing) {
      const hidden = host.todos().some(todo => todo.status === 'done');
      emptyNote.replaceChildren(el('strong', '', 'Nothing open on the map'),
        el('p', '', 'Double-click anywhere to add a todo, or type one above.' + (hidden ? ' Finished todos are hidden. Use Show done to see them.' : '')));
    }
  }

  function layoutPass() {
    measure();
    ensurePlaced();
    positionNodes();
    drawOverlay();
    paintChrome();
  }

  function paint() {
    if (!root) return;
    if (drag || renaming) {
      dirty = true;
      return;
    }
    dirty = false;
    const focused = root.contains(document.activeElement) ? document.activeElement.closest?.('.map-node')?.dataset.id : null;
    paintNodes();
    buildFrames();
    if (root.isConnected) layoutPass();
    paintSelection();
    paintPanel();
    if (focused) focusNode(focused, { reveal: false });
  }

  function afterDrag() {
    if (dirty) paint();
  }

  // ── Selection ────────────────────────────────────────────
  function onNodeClick(event, id) {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    selectedEdge = null;
    hideEdgeRemove();
    if (event.shiftKey) {
      if (selection.has(id)) selection.delete(id);
      else selection.add(id);
      focusId = id;
      if (selection.size === 1) host.select([...selection][0]);
      else if (host.selectedId()) host.deselect();
      paintSelection();
      paintPanel();
      return;
    }
    selection = new Set([id]);
    focusId = id;
    host.select(id);
    paintSelection();
  }

  function clearSelection() {
    selection.clear();
    selectedEdge = null;
    hideEdgeRemove();
    if (host.selectedId()) host.deselect();
    paintSelection();
    paintPanel();
  }

  function focusNode(id, { reveal = true } = {}) {
    const main = nodeOf(id)?.querySelector('.map-node-main');
    if (!main) return;
    focusId = id;
    for (const node of nodeLayer.querySelectorAll('.map-node-main')) node.tabIndex = node === main ? 0 : -1;
    main.focus({ preventScroll: true });
    if (reveal) ensureVisible(id);
  }

  // The nearest node in an arrow key's direction, favouring ones straight ahead.
  function nearest(id, key) {
    const from = rectOf(host.find(id));
    if (!from) return null;
    const cx = from.x + from.w / 2;
    const cy = from.y + from.h / 2;
    const [ax, ay] = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[key];
    let best = null;
    for (const todo of visibleTodos()) {
      if (todo.id === id) continue;
      const rect = rectOf(todo);
      if (!rect) continue;
      const dx = rect.x + rect.w / 2 - cx;
      const dy = rect.y + rect.h / 2 - cy;
      const ahead = dx * ax + dy * ay;
      const side = Math.abs(dx * ay - dy * ax);
      if (ahead <= 0 || side > ahead * 2) continue;
      const score = ahead + side * 2;
      if (!best || score < best.score) best = { id: todo.id, score };
    }
    return best?.id ?? null;
  }

  // ── Edges ────────────────────────────────────────────────
  function showEdgeRemove(key) {
    const mid = edgeMids.get(key);
    if (!mid || drag) return;
    clearTimeout(edgeTimer);
    edgeRemove.dataset.key = key;
    edgeRemove.style.left = mid.x + 'px';
    edgeRemove.style.top = mid.y + 'px';
    edgeRemove.hidden = false;
    for (const edge of svg.querySelectorAll('.map-edge.is-hover')) edge.classList.remove('is-hover');
    svg.querySelector(`.map-edge[data-key="${CSS.escape(key)}"]`)?.classList.add('is-hover');
  }

  function hideEdgeRemove(delay = 0) {
    clearTimeout(edgeTimer);
    const hide = () => {
      if (!edgeRemove || edgeRemove.dataset.key === selectedEdge) return;
      edgeRemove.hidden = true;
      svg?.querySelector('.map-edge.is-hover')?.classList.remove('is-hover');
    };
    if (delay) edgeTimer = setTimeout(hide, delay);
    else hide();
  }

  function selectEdge(key) {
    selection.clear();
    if (host.selectedId()) host.deselect();
    selectedEdge = key;
    showEdgeRemove(key);
    paintSelection();
    paintPanel();
    root.focus({ preventScroll: true });
  }

  function removeEdge(key) {
    const [from, to] = key.split('>');
    selectedEdge = null;
    edgeRemove.hidden = true;
    host.removeBlocker(to, from);
  }

  // ── Pointer interactions ─────────────────────────────────
  function track(event, move, up) {
    const pointer = event.pointerId;
    const onMove = next => {
      if (next.pointerId === pointer) move(next);
    };
    const onUp = next => {
      if (next.pointerId !== pointer) return;
      cleanup();
      up(next);
    };
    const onCancel = next => {
      if (next.pointerId !== pointer) return;
      cleanup();
      cancelDrag();
    };
    function cleanup() {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
    }
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    drag.cleanup = cleanup;
  }

  function cancelDrag() {
    if (!drag) return;
    const current = drag;
    drag = null;
    current.cleanup?.();
    current.draft?.remove();
    marquee.hidden = true;
    root.classList.remove('is-dragging', 'is-connecting', 'is-connect-bad', 'is-panning-active', 'is-resizing', 'is-resizing-e', 'is-resizing-s', 'is-resizing-se');
    for (const node of nodeLayer.querySelectorAll('.is-dragging, .is-source, .is-connect-ok, .is-connect-bad')) {
      node.classList.remove('is-dragging', 'is-source', 'is-connect-ok', 'is-connect-bad');
    }
    positionNodes();
    drawOverlay();
    afterDrag();
  }

  function startPan(event) {
    event.preventDefault();
    drag = { type: 'pan', sx: event.clientX, sy: event.clientY, origin: { ...view } };
    root.classList.add('is-panning-active');
    track(event, next => {
      view = { ...view, x: drag.origin.x + next.clientX - drag.sx, y: drag.origin.y + next.clientY - drag.sy };
      applyView();
    }, () => {
      drag = null;
      root.classList.remove('is-panning-active');
      afterDrag();
    });
  }

  function startNodeDrag(event, id, { group = null } = {}) {
    const members = group
      ? visibleTodos().filter(todo => todo.group === group && todo.place).map(todo => todo.id)
      : selection.has(id) && selection.size > 1 ? [...selection].filter(other => host.find(other)?.place) : [id];
    if (!group && !host.find(id)?.place) return;
    const frame = group ? frames.get(group) : null;
    const sized = group ? host.findGroup(group) : null;
    // A resized frame moves its own rectangle. Others move the outline drawn around their todos.
    const origin = sized?.size && sized.place ? { ...sized.place } : frame ? { x: frame.x, y: frame.y } : null;
    drag = {
      type: group ? 'group' : 'node', id, gid: group, ids: members, sx: event.clientX, sy: event.clientY, moved: false,
      positions: new Map(), target: null, origin, groupPlace: null,
    };
    track(event, next => {
      const dx = next.clientX - drag.sx;
      const dy = next.clientY - drag.sy;
      if (!drag.moved) {
        if (Math.hypot(dx, dy) < 4) return;
        drag.moved = true;
        hideEdgeRemove();
        closeMenu();
        if (drag.type === 'node') {
          const own = host.find(id).group;
          drag.frames = computeFrames({ exclude: new Set(drag.ids) });
          if (own && frames.has(own)) drag.frames.set(own, frames.get(own));
        }
        root.classList.add('is-dragging');
        for (const other of drag.ids) nodeOf(other)?.classList.add('is-dragging');
      }
      for (const other of drag.ids) {
        const start = host.find(other).place;
        drag.positions.set(other, { x: Math.round(start.x + dx / view.k), y: Math.round(start.y + dy / view.k) });
      }
      if (drag.origin) drag.groupPlace = { x: Math.round(drag.origin.x + dx / view.k), y: Math.round(drag.origin.y + dy / view.k) };
      if (drag.type === 'node') drag.target = frameAt(drag.frames, toWorld(next.clientX, next.clientY));
      scheduleOverlay();
    }, () => finishMove());
  }

  function finishMove() {
    const current = drag;
    drag = null;
    root.classList.remove('is-dragging');
    if (!current.moved) return afterDrag();
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 0);
    const changes = { todos: {}, groups: {} };
    const affected = new Set();
    const target = current.type === 'node' ? current.target?.id ?? null : undefined;
    for (const id of current.ids) {
      const todo = host.find(id);
      if (!todo) continue;
      const change = { place: current.positions.get(id) };
      if (target !== undefined && (todo.group ?? null) !== target) change.group = target;
      if (todo.group) affected.add(todo.group);
      changes.todos[id] = change;
    }
    if (target) affected.add(target);
    if (current.type === 'group') {
      affected.add(current.gid);
      if (current.groupPlace) changes.groups[current.gid] = { place: current.groupPlace };
    }
    applyLocal(changes);
    // Keep each frame's origin where it is drawn, so an emptied frame stays in place.
    const after = computeFrames();
    for (const id of affected) {
      // A resized frame stays where it was put. Its header drag already moved it.
      if (host.findGroup(id)?.size) continue;
      const frame = after.get(id);
      if (frame && !frame.empty) changes.groups[id] = { place: { x: Math.round(frame.x), y: Math.round(frame.y) } };
    }
    const moved = current.ids.length;
    const joined = target ? host.findGroup(target) : null;
    host.saveLayout(changes);
    paint();
    if (joined && current.ids.some(id => changes.todos[id]?.group === target)) {
      host.toast(`Moved ${moved === 1 ? 'the todo' : count(moved, 'todo')} to ${groupLabel(joined, host.today())}.`);
    }
  }

  // Drags a frame's right edge, bottom edge or corner. It cannot shrink past its todos.
  function startResize(event, id, edge) {
    event.preventDefault();
    const frame = frames.get(id);
    if (!frame) return;
    const members = visibleTodos().filter(todo => todo.group === id).map(rectOf).filter(Boolean);
    const box = boundsOf(members);
    const minW = Math.max(FRAME.minW, box ? box.x + box.w + FRAME.pad - frame.x : 0);
    const minH = Math.max(box ? 0 : FRAME.minH, box ? box.y + box.h + FRAME.pad - frame.y : 0, FRAME.head + 24);
    drag = { type: 'resize', gid: id, sx: event.clientX, sy: event.clientY, moved: false, rect: { x: frame.x, y: frame.y, w: frame.w, h: frame.h } };
    hideEdgeRemove();
    closeMenu(false);
    root.classList.add('is-resizing', `is-resizing-${edge}`);
    track(event, next => {
      const dx = (next.clientX - drag.sx) / view.k;
      const dy = (next.clientY - drag.sy) / view.k;
      drag.moved ||= Math.hypot(dx, dy) > 1;
      drag.rect = {
        ...drag.rect,
        w: edge === 's' ? frame.w : Math.round(Math.max(minW, frame.w + dx)),
        h: edge === 'e' ? frame.h : Math.round(Math.max(minH, frame.h + dy)),
      };
      scheduleOverlay();
    }, () => {
      const current = drag;
      drag = null;
      root.classList.remove('is-resizing', `is-resizing-${edge}`);
      if (!current.moved) return afterDrag();
      const { x, y, w, h } = current.rect;
      host.saveLayout({ groups: { [id]: { place: { x: Math.round(x), y: Math.round(y) }, size: { w, h } } } });
      paint();
    });
  }

  // Lets a resized frame fit its todos again.
  function fitFrame(id) {
    const group = host.findGroup(id);
    if (!group?.size) return;
    const change = { size: null };
    const members = visibleTodos().filter(todo => todo.group === id).map(rectOf).filter(Boolean);
    const box = boundsOf(members);
    if (box) change.place = { x: Math.round(box.x - FRAME.pad), y: Math.round(box.y - FRAME.head) };
    const changes = { groups: { [id]: change } };
    const before = host.layoutSnapshot(changes);
    host.saveLayout(changes);
    paint();
    host.toast(`Fitted ${groupLabel(group, host.today())} to its todos.`, { label: 'Undo', run: async () => {
      await host.saveLayout(before);
      paint();
    } });
  }

  function startConnect(event, source) {
    event.preventDefault();
    event.stopPropagation();
    const byId = byIdOf(host.todos());
    const from = rectOf(host.find(source));
    if (!from) return;
    const draft = svgNode('path', 'map-edge-draft');
    svg.append(draft);
    drag = { type: 'connect', source, draft, target: null, valid: false, point: null };
    hideEdgeRemove();
    root.classList.add('is-connecting');
    nodeOf(source)?.classList.add('is-source');
    track(event, next => {
      const point = toWorld(next.clientX, next.clientY);
      drag.point = point;
      const hit = document.elementFromPoint(next.clientX, next.clientY)?.closest?.('.map-node');
      const target = hit && nodeLayer.contains(hit) && hit.dataset.id !== source ? hit.dataset.id : null;
      if (drag.target !== target) nodeOf(drag.target)?.classList.remove('is-connect-ok', 'is-connect-bad');
      drag.target = target;
      const other = target ? host.find(target) : null;
      drag.valid = Boolean(other) && !other.dependsOn.includes(source) && !createsCycle(byId, source, target);
      if (other) nodeOf(target)?.classList.add(drag.valid ? 'is-connect-ok' : 'is-connect-bad');
      root.classList.toggle('is-connect-bad', Boolean(other) && !drag.valid);
      const end = drag.valid ? inPort(rectOf(other)) : point;
      const path = curve(outPort(from), end);
      draft.setAttribute('d', path.d + ' ' + path.head);
    }, async next => {
      const current = drag;
      cancelDrag();
      if (current.valid) {
        try {
          await host.addBlocker(current.target, current.source);
        } catch (error) {
          host.fail(error);
        }
        return;
      }
      if (current.target) {
        const other = host.find(current.target);
        host.toast(other?.dependsOn.includes(current.source) ? 'These todos are already connected.' : 'That would make a loop of todos blocking each other.');
        return;
      }
      const over = document.elementFromPoint(next.clientX, next.clientY);
      if (!current.point || !over || (over !== root && !world.contains(over)) || over.closest('.map-group-head, .map-edge-remove')) return;
      const frame = frameAt(frames, current.point);
      openEditor({ x: current.point.x + 12, y: current.point.y - NODE.h / 2 }, {
        dependsOn: [current.source], group: frame?.id ?? null, project: host.find(current.source)?.project ?? '',
      });
    });
  }

  function startMarquee(event) {
    const additive = event.shiftKey;
    const base = additive ? new Set(selection) : new Set();
    const start = toWorld(event.clientX, event.clientY);
    const bounds = root.getBoundingClientRect();
    drag = { type: 'marquee', sx: event.clientX, sy: event.clientY, moved: false };
    root.focus({ preventScroll: true });
    closeMenu();
    track(event, next => {
      if (!drag.moved && Math.hypot(next.clientX - drag.sx, next.clientY - drag.sy) < 4) return;
      drag.moved = true;
      Object.assign(marquee.style, {
        left: Math.min(drag.sx, next.clientX) - bounds.left + 'px', top: Math.min(drag.sy, next.clientY) - bounds.top + 'px',
        width: Math.abs(next.clientX - drag.sx) + 'px', height: Math.abs(next.clientY - drag.sy) + 'px',
      });
      marquee.hidden = false;
      const end = toWorld(next.clientX, next.clientY);
      const box = { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), w: Math.abs(end.x - start.x), h: Math.abs(end.y - start.y) };
      selection = new Set(base);
      for (const todo of visibleTodos()) {
        const rect = rectOf(todo);
        if (rect && touches(rect, box)) selection.add(todo.id);
      }
      paintSelection();
    }, () => {
      const current = drag;
      drag = null;
      marquee.hidden = true;
      if (!current.moved) {
        if (!additive) clearSelection();
        return afterDrag();
      }
      selectedEdge = null;
      hideEdgeRemove();
      if (selection.size === 1) host.select([...selection][0]);
      else if (host.selectedId()) host.deselect();
      if (selection.size) focusId = [...selection].at(-1);
      paintSelection();
      paintPanel();
      afterDrag();
    });
  }

  function onPointerDown(event) {
    if (editor && !editor.node.contains(event.target)) editor.input.blur();
    if (event.target.closest('.map-panel, .map-toolbar, .map-menu, .map-editor, .map-hint, .map-edge-remove, .map-group-rename')) return;
    if (menu) closeMenu(false);
    if (event.button === 1 || (event.button === 0 && spaceHeld)) return startPan(event);
    if (event.button !== 0 || drag) return;
    const port = event.target.closest('.map-port');
    if (port) return startConnect(event, port.closest('.map-node').dataset.id);
    if (event.target.closest('.todo-check')) return;
    const resize = event.target.closest('.map-group-resize');
    if (resize) return startResize(event, resize.closest('.map-group').dataset.id, resize.dataset.edge);
    const head = event.target.closest('.map-group-head');
    if (head) {
      if (event.target.closest('button')) return;
      return startNodeDrag(event, null, { group: head.closest('.map-group').dataset.id });
    }
    const node = event.target.closest('.map-node');
    if (node) return startNodeDrag(event, node.dataset.id);
    const edge = event.target.closest('.map-edge');
    if (edge) {
      event.preventDefault();
      return selectEdge(edge.dataset.key);
    }
    startMarquee(event);
  }

  function onWheel(event) {
    if (event.target.closest('.map-panel, .map-menu')) return;
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : 1;
    if (event.ctrlKey || event.metaKey) {
      zoomAt(event.clientX, event.clientY, view.k * Math.exp(-event.deltaY * unit * (event.ctrlKey ? 0.01 : 0.0015)));
    } else {
      view = { ...view, x: view.x - event.deltaX * unit, y: view.y - event.deltaY * unit };
      applyView();
    }
  }

  function onDoubleClick(event) {
    const resize = event.target.closest('.map-group-resize');
    if (resize) return fitFrame(resize.closest('.map-group').dataset.id);
    if (event.target.closest('.map-node, .map-panel, .map-toolbar, .map-menu, .map-editor, .map-hint, .map-group-head, .map-edge-remove, .map-edge')) return;
    const point = toWorld(event.clientX, event.clientY);
    const frame = event.target.closest('.map-group');
    openEditor({ x: point.x - NODE.w / 2, y: point.y - NODE.h / 2 }, { group: frame?.dataset.id ?? null });
  }

  // ── Inline editors ───────────────────────────────────────
  function openEditor(at, { dependsOn = [], group = null, project } = {}) {
    editor?.input.blur();
    const input = el('input', 'map-editor-input');
    input.type = 'text';
    input.maxLength = 500;
    input.placeholder = dependsOn.length ? 'New todo it blocks' : 'New todo';
    input.setAttribute('aria-label', dependsOn.length ? 'Title of a new todo blocked by the selected one' : 'New todo title');
    const node = el('div', 'map-editor', icon('plus'), input, el('kbd', '', '↵'));
    const place = { x: Math.round(at.x), y: Math.round(at.y) };
    node.style.left = place.x + 'px';
    node.style.top = place.y + 'px';
    world.append(node);
    let draft = null;
    const source = dependsOn[0] && rectOf(host.find(dependsOn[0]));
    if (source) {
      draft = svgNode('path', 'map-edge-draft');
      const path = curve(outPort(source), { x: place.x, y: place.y + 26 });
      draft.setAttribute('d', path.d + ' ' + path.head);
      svg.append(draft);
    }
    let finished = false;
    const finish = async commit => {
      if (finished) return;
      finished = true;
      const parsed = parseQuickAdd(input.value);
      node.remove();
      draft?.remove();
      editor = null;
      if (!commit || !parsed.title) {
        root?.focus({ preventScroll: true });
        afterDrag();
        return;
      }
      try {
        const extra = { place, dependsOn, group };
        if (project !== undefined) extra.project = project;
        const todo = await host.create(parsed, extra);
        selection = new Set([todo.id]);
        focusId = todo.id;
        paintSelection();
        focusNode(todo.id);
      } catch (error) {
        host.fail(error);
      }
    };
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        finish(true);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        finish(false);
      }
    });
    input.addEventListener('blur', () => finish(true));
    editor = { node, input, finish };
    input.focus({ preventScroll: true });
  }

  function renameGroup(id) {
    const label = frameNodes.get(id)?.querySelector('.map-group-label');
    const group = host.findGroup(id);
    if (!label || !group) return;
    const today = host.today();
    const current = groupLabel(group, today);
    const input = el('input', 'map-group-rename');
    input.type = 'text';
    input.maxLength = 120;
    input.value = group.name || current;
    input.setAttribute('aria-label', 'Group name');
    label.replaceWith(input);
    renaming = true;
    input.focus();
    input.select();
    let finished = false;
    const finish = async commit => {
      if (finished) return;
      finished = true;
      renaming = false;
      const typed = input.value.replace(/\s+/g, ' ').trim();
      // A dated group renamed to its own day label keeps following the date.
      const name = group.date && typed.toLocaleLowerCase() === relativeDay(group.date, today).toLocaleLowerCase() ? '' : typed;
      const keepFocus = document.activeElement === input || !document.activeElement || document.activeElement === document.body;
      if (commit && name !== group.name && (name || group.date)) await host.updateGroup(id, { name });
      paint();
      if (keepFocus) root?.focus({ preventScroll: true });
    };
    input.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.key === 'Enter') {
        event.preventDefault();
        finish(true);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        finish(false);
      }
    });
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('pointerdown', event => event.stopPropagation());
    input.addEventListener('dblclick', event => event.stopPropagation());
  }

  // ── Menus ────────────────────────────────────────────────
  function closeMenu(focusAnchor = true) {
    if (!menu) return;
    const { node, anchor, outside } = menu;
    menu = null;
    node.remove();
    document.removeEventListener('pointerdown', outside, true);
    anchor?.setAttribute('aria-expanded', 'false');
    if (focusAnchor && anchor?.isConnected) anchor.focus({ preventScroll: true });
  }

  function openMenu(anchor, items, { title } = {}) {
    closeMenu(false);
    const node = el('div', 'map-menu');
    node.setAttribute('role', 'menu');
    if (title) node.append(el('p', 'map-menu-title', title));
    for (const item of items.filter(Boolean)) {
      if (item.separator) {
        node.append(el('hr', 'map-menu-separator'));
        continue;
      }
      if ('date' in item) {
        const input = el('input', 'map-menu-date');
        input.type = 'date';
        input.value = item.date ?? '';
        input.addEventListener('change', () => {
          if (!input.value) return;
          closeMenu();
          item.run(input.value);
        });
        node.append(el('label', 'map-menu-item is-date', el('span', 'map-menu-gap'), el('span', '', item.label), input));
        continue;
      }
      const option = el('button', `map-menu-item${item.danger ? ' is-danger' : ''}`,
        item.checked ? icon('check') : el('span', 'map-menu-gap'), el('span', '', item.label),
        item.hint ? el('span', 'map-menu-hint', item.hint) : null);
      option.type = 'button';
      option.setAttribute('role', 'menuitem');
      option.addEventListener('click', () => {
        closeMenu(false);
        item.run();
      });
      node.append(option);
    }
    node.addEventListener('keydown', event => {
      const options = [...node.querySelectorAll('button, input')];
      const at = options.indexOf(document.activeElement);
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeMenu();
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        options[(at + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length]?.focus();
      } else if (event.key === 'Tab') closeMenu(false);
    });
    const outside = event => {
      if (menu && !node.contains(event.target) && !anchor.contains(event.target)) closeMenu(false);
    };
    root.append(node);
    const bounds = root.getBoundingClientRect();
    const box = anchor.getBoundingClientRect();
    const left = clamp(box.left - bounds.left, 8, bounds.width - node.offsetWidth - 8);
    const below = box.bottom - bounds.top + 6;
    const top = below + node.offsetHeight > bounds.height - 8 ? Math.max(8, box.top - bounds.top - node.offsetHeight - 6) : below;
    Object.assign(node.style, { left: left + 'px', top: top + 'px' });
    anchor.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', outside, true);
    menu = { node, anchor, outside };
    node.querySelector('button, input')?.focus({ preventScroll: true });
  }

  function groupMenu(anchor) {
    const today = host.today();
    const members = [...selection].filter(id => host.find(id));
    const day = (date, word) => {
      const existing = dayGroup(host.groups(), date);
      return {
        label: existing ? (members.length ? `Move to ${word}` : `Show ${word}`) : word,
        hint: dayName(date),
        run: () => groupAs(date),
      };
    };
    openMenu(anchor, [day(today, 'Today'), day(shiftDay(today, 1), 'Tomorrow'), { label: 'Named group…', run: () => groupAs(null) }],
      { title: members.length ? `Group ${count(members.length, 'todo')}` : 'New group' });
  }

  async function groupAs(date) {
    const members = preferred([...selection].filter(id => host.find(id)));
    const existing = date ? dayGroup(host.groups(), date) : null;
    if (existing) {
      if (!members.length) return fitGroup(existing.id);
      const changes = { todos: Object.fromEntries(members.map(id => [id, { group: existing.id, place: null }])) };
      const before = host.layoutSnapshot(changes);
      await host.saveLayout(changes);
      host.toast(`Moved ${count(members.length, 'todo')} to ${groupLabel(existing, host.today())}.`, { label: 'Undo', run: () => host.saveLayout(before) });
      return;
    }
    const box = boundsOf(members.map(id => rectOf(host.find(id))).filter(Boolean));
    const place = box ? { x: box.x - FRAME.pad, y: box.y - FRAME.head } : freeSpot(FRAME.minW, FRAME.minH);
    try {
      const group = await host.createGroup({ name: date ? '' : 'New group', date, place, members });
      if (members.length > 1) {
        // Gather the members into a tidy block inside the new frame.
        const block = layoutBlock(members, byIdOf(host.todos()), size);
        const changes = { todos: {} };
        for (const [id, at] of block.positions) changes.todos[id] = { place: { x: place.x + FRAME.pad + at.x, y: place.y + FRAME.head + at.y } };
        await host.saveLayout(changes);
      }
      if (!date) requestAnimationFrame(() => renameGroup(group.id));
    } catch (error) {
      host.fail(error);
    }
  }

  async function ungroupSelection() {
    const members = [...selection].filter(id => host.find(id)?.group);
    if (!members.length) return;
    const changes = { todos: Object.fromEntries(members.map(id => [id, { group: null }])) };
    const before = host.layoutSnapshot(changes);
    await host.saveLayout(changes);
    host.toast(`Removed ${count(members.length, 'todo')} from ${members.length === 1 ? 'its group' : 'their groups'}.`, { label: 'Undo', run: () => host.saveLayout(before) });
  }

  function frameMenu(id, anchor) {
    const group = host.findGroup(id);
    if (!group) return;
    const today = host.today();
    const tomorrow = shiftDay(today, 1);
    const members = host.todos().filter(todo => todo.group === id);
    const open = members.some(todo => todo.status !== 'done');
    const label = groupLabel(group, today);
    openMenu(anchor, [
      { label: 'Rename', run: () => renameGroup(id) },
      { separator: true },
      { label: 'Today', checked: group.date === today, hint: dayName(today), run: () => host.updateGroup(id, { date: today }) },
      { label: 'Tomorrow', checked: group.date === tomorrow, hint: dayName(tomorrow), run: () => host.updateGroup(id, { date: tomorrow }) },
      { label: 'Another day', date: group.date, run: date => host.updateGroup(id, { date }) },
      // An unnamed group keeps its current label as its name when the date goes.
      group.date ? { label: 'Clear date', run: () => host.updateGroup(id, { date: null, name: group.name || label }) } : null,
      { separator: true },
      isPastGroup(group, today) && open ? { label: 'Move unfinished to today', run: () => host.carryOver(id) } : null,
      { label: 'Open as list', run: () => host.openGroupList(id) },
      members.length > 1 ? { label: 'Tidy group', run: () => tidyGroup(id) } : null,
      group.size ? { label: 'Fit to its todos', run: () => fitFrame(id) } : null,
      { separator: true },
      { label: 'Delete group', danger: true, run: () => host.removeGroup(id) },
    ], { title: label });
  }

  // ── Layout commands ──────────────────────────────────────
  function commitTidy(changes, message) {
    const before = host.layoutSnapshot(changes);
    host.saveLayout(changes);
    paint();
    host.toast(message, { label: 'Undo', run: async () => {
      await host.saveLayout(before);
      paint();
    } });
  }

  function tidy() {
    const shown = visibleTodos();
    const scope = selection.size > 1 ? [...selection].filter(id => host.find(id)) : null;
    const ids = scope ?? shown.map(todo => todo.id);
    if (!ids.length) return;
    const inScope = new Set(ids);
    const arrange = host.groups().filter(group => scope
      ? shown.some(todo => todo.group === group.id && inScope.has(todo.id))
      : frames.has(group.id));
    const box = boundsOf(ids.map(id => rectOf(host.find(id))).filter(Boolean));
    const origin = scope && box ? { x: box.x, y: box.y } : { x: 0, y: 0 };
    commitTidy(tidyChanges(ids, arrange, origin), scope ? `Tidied ${count(ids.length, 'todo')}.` : 'Tidied the map.');
    if (scope) fitSelection();
    else fit();
  }

  function tidyGroup(id) {
    const group = host.findGroup(id);
    const frame = frames.get(id);
    const ids = visibleTodos().filter(todo => todo.group === id).map(todo => todo.id);
    if (!group || !frame || !ids.length) return;
    commitTidy(tidyChanges(ids, [group], { x: frame.x, y: frame.y }), `Tidied ${groupLabel(group, host.today())}.`);
  }

  // ── Keyboard ─────────────────────────────────────────────
  function onKeyDown(event) {
    if (event.target.closest('.map-panel, .map-toolbar, .map-menu, .map-editor') || event.target.matches('input, textarea, select')) return;
    const id = host.selectedId() ?? (selection.size === 1 ? [...selection][0] : null);
    const todo = id ? host.find(id) : null;
    const plain = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
    const command = (event.metaKey || event.ctrlKey) && !event.altKey;
    const key = event.key.toLowerCase();
    if (event.key === 'Escape') {
      if (drag) cancelDrag();
      else if (menu) closeMenu();
      else if (selection.size || selectedEdge || host.selectedId()) {
        clearSelection();
        root.focus({ preventScroll: true });
      } else return;
    } else if (event.key === ' ' && !event.repeat) {
      spaceHeld = true;
      root.classList.add('is-panning');
    } else if (event.key === ' ') {
      // Holding Space keeps the hand tool.
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && selectedEdge) removeEdge(selectedEdge);
    else if (command && key === 'a') {
      selection = new Set(visibleTodos().map(other => other.id));
      if (host.selectedId()) host.deselect();
      paintSelection();
      paintPanel();
    } else if (command && key === 'g' && event.shiftKey) ungroupSelection();
    else if (command && key === 'g') {
      if (selection.size) groupMenu(root.querySelector('.map-new-group'));
    } else if (event.shiftKey && event.code === 'Digit1') fit();
    else if (event.shiftKey && event.code === 'Digit2') fitSelection();
    else if (event.key.startsWith('Arrow') && plain) {
      const from = todo?.id ?? focusId;
      if (!from) return;
      const next = nearest(from, event.key);
      if (!next) return;
      selection = new Set([next]);
      host.select(next);
      paintSelection();
      focusNode(next);
    } else if (!todo || selection.size > 1) return;
    else if (event.key === 'Enter' && plain) {
      host.select(todo.id);
      host.focusTitle();
    } else if (key === 'n' && event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) {
      const rect = rectOf(todo);
      if (rect) openEditor({ x: rect.x + rect.w + NODE.gapX, y: rect.y }, { dependsOn: [todo.id], group: todo.group, project: todo.project });
    } else if (key === 'x' && plain) host.setStatus(todo.id, todo.status === 'done' ? 'todo' : 'done');
    else if (key === 's' && plain) host.setStatus(todo.id, todo.status === 'doing' ? 'todo' : 'doing');
    else if (['0', '1', '2'].includes(event.key) && plain) {
      const priority = Number(event.key);
      host.setPriority(todo.id, todo.priority === priority ? null : priority);
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && (plain || event.metaKey)) host.remove(todo.id);
    else return;
    event.preventDefault();
  }

  window.addEventListener('keyup', event => {
    if (event.key !== ' ') return;
    spaceHeld = false;
    root?.classList.remove('is-panning');
  });
  window.addEventListener('blur', () => {
    spaceHeld = false;
    root?.classList.remove('is-panning');
  });

  // ── Building ─────────────────────────────────────────────
  function tool(className, glyph, label, title) {
    const control = el('button', `map-tool ${className}`, icon(glyph), label ? el('span', '', label) : null);
    control.type = 'button';
    if (title) control.title = title;
    if (!label) control.setAttribute('aria-label', title);
    return control;
  }

  function toolbar() {
    const add = el('div', 'map-toolbar map-toolbar-add', addForm);
    const newGroup = tool('map-new-group', 'frame', 'New group', 'Make a group for today, tomorrow or anything else (⌘G with a selection)');
    newGroup.append(icon('down'));
    newGroup.setAttribute('aria-haspopup', 'menu');
    newGroup.setAttribute('aria-expanded', 'false');
    newGroup.addEventListener('click', () => (menu?.anchor === newGroup ? closeMenu() : groupMenu(newGroup)));
    const tidyButton = tool('', 'tidy', 'Tidy', 'Lay out the selection, or the whole map, automatically');
    tidyButton.addEventListener('click', () => tidy());
    doneToggle = tool('map-done-toggle', 'check', 'Show done', 'Show finished todos');
    doneToggle.setAttribute('aria-pressed', String(showDone));
    doneToggle.addEventListener('click', () => {
      showDone = !showDone;
      store('worklog-map-done', showDone);
      paint();
    });
    const zoomOut = tool('map-zoom', 'minus', '', 'Zoom out');
    zoomOut.addEventListener('click', () => zoomBy(1 / 1.2));
    zoomLabel = el('button', 'map-tool map-zoom-label', Math.round(view.k * 100) + '%');
    zoomLabel.type = 'button';
    zoomLabel.title = 'Zoom to 100%';
    zoomLabel.addEventListener('click', () => zoomBy(1 / view.k));
    const zoomIn = tool('map-zoom', 'plus', '', 'Zoom in');
    zoomIn.addEventListener('click', () => zoomBy(1.2));
    const fitButton = tool('', 'fit', 'Fit', 'Fit everything in view (⇧1)');
    fitButton.addEventListener('click', () => fit());
    const tools = el('div', 'map-toolbar map-toolbar-tools', newGroup, tidyButton, doneToggle, el('span', 'map-tool-divider'),
      zoomOut, zoomLabel, zoomIn, fitButton);
    return [add, tools];
  }

  function render(options) {
    addForm = options.addForm;
    detailBox = options.detailBox;
    const focused = root?.contains(document.activeElement) ? document.activeElement.closest?.('.map-node')?.dataset.id : null;
    if (focused) restoreFocus = focused;
    cancelDrag();
    closeMenu(false);
    editor = null;
    renaming = false;
    root = el('section', 'todo-map');
    root.tabIndex = 0;
    root.setAttribute('aria-label', 'Todo map');
    root.setAttribute('aria-roledescription', 'canvas');
    world = el('div', 'map-world');
    frameLayer = el('div', 'map-frames');
    svg = svgNode('svg', 'map-edges');
    svg.setAttribute('aria-hidden', 'true');
    nodeLayer = el('div', 'map-nodes');
    edgeRemove = button('map-edge-remove', 'Remove this dependency', 'close');
    edgeRemove.hidden = true;
    edgeRemove.addEventListener('click', () => removeEdge(edgeRemove.dataset.key));
    edgeRemove.addEventListener('pointerenter', () => clearTimeout(edgeTimer));
    edgeRemove.addEventListener('pointerleave', () => hideEdgeRemove(250));
    world.append(frameLayer, svg, nodeLayer, edgeRemove);
    marquee = el('div', 'map-marquee');
    marquee.hidden = true;
    const close = button('icon-button map-panel-close', 'Close details', 'close');
    close.addEventListener('click', () => {
      clearSelection();
      root.focus({ preventScroll: true });
    });
    panelTitle = el('span', 'map-panel-title', 'Todo');
    panelBody = el('div', 'map-panel-body');
    panel = el('aside', 'map-panel', el('div', 'map-panel-head', panelTitle, close), panelBody);
    panel.hidden = true;
    panel.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !event.defaultPrevented && !event.target.matches('input, textarea, select')) {
        const id = host.selectedId();
        clearSelection();
        if (id) focusNode(id, { reveal: false });
      }
    });
    const port = el('span', 'map-hint-port');
    const hint = el('p', 'map-hint', 'Drag ', port, ' to connect · Double-click to add · Drag empty space to select · Scroll to pan · Pinch to zoom · ⇧N adds a todo it blocks');
    emptyNote = el('div', 'map-empty');
    emptyNote.hidden = true;
    stats = el('p', 'map-stats');
    root.append(world, marquee, el('div', 'map-top', ...toolbar()), hint, stats, emptyNote, panel);
    root.addEventListener('pointerdown', onPointerDown);
    root.addEventListener('wheel', onWheel, { passive: false });
    root.addEventListener('dblclick', onDoubleClick);
    root.addEventListener('keydown', onKeyDown);
    root.addEventListener('scroll', () => {
      root.scrollTop = 0;
      root.scrollLeft = 0;
    });
    svg.addEventListener('pointerover', event => {
      const edge = event.target.closest?.('.map-edge');
      if (edge) showEdgeRemove(edge.dataset.key);
    });
    svg.addEventListener('pointerout', event => {
      if (event.target.closest?.('.map-edge')) hideEdgeRemove(250);
    });
    paintNodes();
    buildFrames();
    applyView();
    return root;
  }

  function afterRender() {
    if (!root?.isConnected) return;
    sizeRoot();
    layoutPass();
    paintSelection();
    paintPanel();
    if (pendingGroup) {
      fitGroup(pendingGroup);
      pendingGroup = null;
      fitPending = false;
    } else if (fitPending) {
      fitPending = false;
      fit();
    }
    applyView();
    if (restoreFocus) {
      focusNode(restoreFocus, { reveal: false });
      restoreFocus = null;
    }
  }

  return {
    render,
    afterRender,
    paint,
    freeSpot,
    isBusy: () => Boolean(drag || editor || menu || renaming),
    visibleIds: () => readingOrder(visibleTodos()).map(todo => todo.id),
    focus: () => root?.focus({ preventScroll: true }),
    focusNode,
    focusGroup(id) {
      pendingGroup = id;
    },
    reveal(id) {
      if (!nodeOf(id)) paint();
      ensureVisible(id, { centre: true });
    },
    retitle(id, text) {
      const node = nodeOf(id)?.querySelector('.map-node-text');
      if (node) node.textContent = text;
    },
    // The details panel opened, closed or switched todos.
    panelChanged() {
      if (!root) return;
      const id = host.selectedId();
      if (id) {
        if (!selection.has(id) || selection.size > 1) selection = new Set([id]);
        focusId = id;
        selectedEdge = null;
      }
      paintSelection();
      paintPanel();
      if (id) requestAnimationFrame(() => ensureVisible(id));
    },
  };
}
