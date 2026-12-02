import { recentProjectEntries, indexProjects, indexProjectTree, folderSessions } from './project-tree.js';
import { createTodoView } from './todo-view.js';

const $ = selector => document.querySelector(selector);

const glyphs = {
  activity: ['M3 12h3l3-7 4 14 3-7h5'],
  search: ['M21 21l-4.3-4.3', 'M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z'],
  calendar: ['M8 3v4m8-4v4M4 10h16', 'M6 5h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z'],
  layers: ['m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5'],
  clock: ['M12 8v4l3 2', 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0Z'],
  tokens: ['m13 2-8 11h6l-1 9 9-12h-6l1-8Z'],
  file: ['M14 3H6v18h12V7l-4-4Zm0 0v5h4M9 12h6m-6 4h6'],
  folder: ['M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z'],
  terminal: ['M4 5h16v14H4z', 'm7 9 3 3-3 3m6 0h4'],
  left: ['m14 6-6 6 6 6'],
  right: ['m10 6 6 6-6 6'],
  down: ['m6 9 6 6 6-6'],
  close: ['m6 6 12 12M6 18 18 6'],
  copy: ['M9 9h11v11H9z', 'M15 6V4H4v11h2'],
  list: ['M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01'],
  sun: ['M12 3v2m0 14v2M5.6 5.6 7 7m10 10 1.4 1.4M3 12h2m14 0h2M5.6 18.4 7 17M17 7l1.4-1.4', 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z'],
  moon: ['M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z'],
  auto: ['M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z', 'M12 3v18a9 9 0 0 0 0-18Z'],
  sparkle: ['M12 3.5 13.7 9 19 10.5 13.7 12 12 17.5 10.3 12 5 10.5 10.3 9Z', 'M18.5 16v4M16.5 18h4'],
  wrench: ['M14.5 6.5a4 4 0 0 0-5.3 5.3L4.5 16.5a1.8 1.8 0 0 0 2.5 2.5l4.7-4.7a4 4 0 0 0 5.3-5.3l-2.4 2.4-2.3-.6-.6-2.3Z'],
  eye: ['M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z', 'M14.5 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z'],
  flask: ['M9.5 3.5h5M10.5 3.5v5.5L5.3 17.8A1.8 1.8 0 0 0 6.9 20.5h10.2a1.8 1.8 0 0 0 1.6-2.7L13.5 9V3.5', 'M7.8 14.5h8.4'],
  bulb: ['M9.5 18h5M10.5 21h3', 'M12 3a6 6 0 0 0-3.6 10.8c.7.5 1.1 1.3 1.1 2.2h5c0-.9.4-1.7 1.1-2.2A6 6 0 0 0 12 3Z'],
  sliders: ['M4 7h9M17 7h3M4 17h3M11 17h9', 'M15 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM9 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z'],
  dot: ['M12 12h.01', 'M19 12a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z'],
  check: ['m5.5 12.5 4 4 9-9'],
  alert: ['M12 7.5v5.5', 'M12 16.5h.01'],
  link: ['M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1', 'M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'],
  unlink: ['M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1', 'M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1', 'M4 4l16 16'],
  todo: ['M8 4h8a4 4 0 0 1 4 4v8a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4V8a4 4 0 0 1 4-4Z', 'm8.5 12.2 2.4 2.4 4.8-5'],
  circle: ['M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z'],
  progress: ['M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z', 'M12 7.5a4.5 4.5 0 0 1 0 9Z'],
  plus: ['M12 5.5v13M5.5 12h13'],
  play: ['M8 5.8v12.4a.8.8 0 0 0 1.2.7l9.8-6.2a.8.8 0 0 0 0-1.4L9.2 5.1a.8.8 0 0 0-1.2.7Z'],
  trash: ['M4.5 7h15M10 11v6M14 11v6', 'M6.5 7l.8 11.2A2 2 0 0 0 9.3 20h5.4a2 2 0 0 0 2-1.8L17.5 7M9.5 7V5.2A1.2 1.2 0 0 1 10.7 4h2.6a1.2 1.2 0 0 1 1.2 1.2V7'],
  grip: ['M9.5 6.5h.01M14.5 6.5h.01M9.5 12h.01M14.5 12h.01M9.5 17.5h.01M14.5 17.5h.01'],
  lock: ['M8 10.5V8a4 4 0 0 1 8 0v2.5', 'M6.5 10.5h11a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1Z'],
  map: ['M4 5.5h5v4H4zM15 4h5v4h-5zM15 16h5v4h-5z', 'M9 7.5h3M12 6v12M12 6h3M12 18h3'],
  frame: ['M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16', 'M8.5 8.5h7v7h-7z'],
  minus: ['M5.5 12h13'],
  fit: ['M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15'],
  tidy: ['M4 5h6v5H4zM14 5h6v5h-6zM4 14h6v5H4zM14 14h6v5h-6z'],
  more: ['M6 12h.01M12 12h.01M18 12h.01'],
};

function icon(name) {
  const namespace = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(namespace, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('icon');
  for (const d of glyphs[name]) {
    const path = document.createElementNS(namespace, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

function el(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children.filter(child => child != null));
  return node;
}

function button(className, label, glyph) {
  const node = el('button', className, icon(glyph));
  node.type = 'button';
  node.setAttribute('aria-label', label);
  node.title = label;
  return node;
}

function ghosttyAction(cwd) {
  if (!cwd?.startsWith('/')) return null;
  const label = el('span', '', 'Open in Ghostty');
  const open = el('button', 'ghostty-button', icon('terminal'), label);
  open.type = 'button';
  const status = el('span', 'ghostty-status');
  status.setAttribute('role', 'status');
  open.addEventListener('click', async () => {
    open.disabled = true;
    label.textContent = 'Opening…';
    status.textContent = '';
    try {
      const response = await fetch('/api/open-in-ghostty', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cwd }),
      });
      if (!response.ok) {
        const result = await response.json();
        status.textContent = result.error || 'Could not open Ghostty.';
      }
    } catch {
      status.textContent = 'Could not reach the local Ghostty opener.';
    } finally {
      open.disabled = false;
      label.textContent = 'Open in Ghostty';
    }
  });
  return el('div', 'ghostty-action', open, status);
}

const dayFormat = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
const shortDay = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'short' });
const number = new Intl.NumberFormat('en-US');
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });
let zone = 'UTC';
let clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: zone });
let zoneTime = new Intl.DateTimeFormat('en-US', { hourCycle: 'h23', hour: 'numeric', minute: 'numeric', second: 'numeric', timeZone: zone });

// Midnight before `time` in the activity time zone.
function dayStart(time) {
  const parts = Object.fromEntries(zoneTime.formatToParts(time).map(part => [part.type, Number(part.value)]));
  return time - ((parts.hour * 60 + parts.minute) * 60 + parts.second) * 1000 - (time % 1000);
}
const parseDay = day => new Date(day + 'T12:00:00');
const formatDay = day => shortDay.format(parseDay(day));

function duration(ms) {
  if (ms < 60_000) return ms > 0 ? '<1m' : '0m';
  const minutes = Math.round(ms / 60_000);
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours}h${minutes % 60 ? ` ${minutes % 60}m` : ''}` : `${minutes}m`;
}

function count(value, noun) {
  return `${number.format(value)} ${noun}${value === 1 ? '' : 's'}`;
}

function timeRange(entry) {
  const start = clock.format(entry.start);
  const end = clock.format(entry.end);
  return start === end ? start : `${start}–${end}`;
}

// Fixed categorical order, validated for colour-vision deficiencies. Names always accompany colour.
const projectColors = ['blue', 'orange', 'aqua', 'yellow', 'magenta', 'green', 'violet', 'red'];
const projectColor = new Map();
const search = $('#search');
const detail = $('#detail');
const detailContent = $('#detail-content');
const main = $('#main');
const viewButtons = [...document.querySelectorAll('.view-nav button')];
const searches = { date: '', project: '', todo: '' };
const sourceFilter = $('#source');
const selectedSource = () => sourceFilter.querySelector('input:checked')?.value ?? '';
const sourceNames = { codex: 'Codex', claude: 'Claude Code', pi: 'Pi' };
let allSessions = [];
let snapshot;
let snapshotText;
let histories = new Map();
let projectTree;
const expandedFolders = new Map();
let treeFocus;
let includeSubfolders = true;
let view = 'date';
let currentProject;
let day;
let savedDay;
let detailRequest = 0;
let detailTrigger;
// The daily report is a tab of the day page, addressed as #report/YYYY-MM-DD.
let tab = 'activity';
let activeReportDay;
let reportTimer = null;
let reportRequest = 0;
let reportState;
let reportStateDay;
let reportLoadedAt = 0;
const availability = new Map();
let savedReports = {};

async function loadSavedReports() {
  try {
    const response = await fetch('/api/daily-reports');
    if (response.ok) savedReports = (await response.json()).days ?? {};
  } catch { /* Markers are optional. */ }
}

function stopReport() {
  reportRequest++;
  clearTimeout(reportTimer);
  reportTimer = null;
}

function showReportRoute() {
  if (!snapshot) return;
  if (/^#(todo|plan)(\/[\w/-]*)?$/.test(location.hash)) {
    view = 'todo';
    tab = 'activity';
    search.value = searches.todo;
    todoView.route(location.hash.slice(1));
    render();
    return;
  }
  const date = location.hash.match(/^#report\/(\d{4}-\d{2}-\d{2})$/)?.[1];
  const previous = tab;
  tab = date ? 'report' : 'activity';
  if (date) {
    view = 'date';
    search.value = searches.date;
    day = date;
  }
  render();
  if (tab !== previous) {
    main.querySelector('h1')?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
}
window.addEventListener('hashchange', showReportRoute);

function setTab(next) {
  if (next === tab) return;
  if (next === 'report') location.hash = 'report/' + day;
  else {
    history.pushState(null, '', location.pathname + location.search);
    showReportRoute();
  }
}

// Another control (search, the project view) implies the activity tab.
function leaveReport() {
  if (tab !== 'report') return;
  history.replaceState(null, '', location.pathname + location.search);
  tab = 'activity';
}

function paintAvailability() {
  const label = document.getElementById('report-availability');
  if (!label) return;
  const known = availability.get(day)?.state;
  label.textContent = known ? known.progress ? 'In progress' : known.report ? 'Saved' : 'Not generated' : '';
  if (known) label.dataset.state = known.progress ? 'progress' : known.report ? 'saved' : 'none';
  else delete label.dataset.state;
}

function rememberAvailability(date, state) {
  availability.set(date, { at: Date.now(), state: { progress: Boolean(state.progress), report: Boolean(state.report) } });
  if (state.report && savedReports[date]?.generated !== state.report.generated) {
    savedReports[date] = { generated: state.report.generated, trigger: state.report.trigger ?? 'manual' };
    const marker = document.querySelector(`.date-item[data-day="${date}"] .date-report`);
    if (marker) marker.hidden = false;
  }
  if (date === day) paintAvailability();
}

function updateAvailability(date) {
  const known = availability.get(date);
  if (known && Date.now() - known.at < 15000) return;
  availability.set(date, { at: Date.now(), state: known?.state });
  fetch('/api/daily-report?day=' + date).then(r => r.ok ? r.json() : null)
    .then(state => { if (state) rememberAvailability(date, state); })
    .catch(() => availability.delete(date));
}
const collapsed = new Set();

$('#search-icon').append(icon('search'));
$('#close-detail').append(icon('close'));
$('#close-detail').addEventListener('click', () => detail.close());
const viewGlyphs = { date: 'calendar', project: 'folder', todo: 'todo' };
for (const control of viewButtons) {
  control.prepend(icon(viewGlyphs[control.dataset.view]));
  control.addEventListener('click', () => {
    if (!snapshot || view === control.dataset.view) return;
    view = control.dataset.view;
    search.value = searches[view];
    if (view === 'todo') {
      leaveReport();
      history.replaceState(null, '', location.pathname + location.search + '#' + todoView.hash());
    } else if (location.hash.startsWith('#todo') || location.hash.startsWith('#plan')) {
      history.replaceState(null, '', location.pathname + location.search);
    }
    if (view === 'date') applyFilter();
    else render();
    window.scrollTo(0, 0);
  });
}
detail.addEventListener('click', event => {
  if (event.target === detail) detail.close();
});
detail.addEventListener('close', () => {
  detailRequest++;
  detailTrigger?.focus({ preventScroll: true });
  detailTrigger = null;
});

document.addEventListener('keydown', event => {
  if (detail.open) return;
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    search.focus();
    search.select();
  }
});
if (!navigator.platform.startsWith('Mac')) $('#search-shortcut').textContent = 'Ctrl K';

const themeToggle = $('#theme-toggle');
const themes = { '': ['auto', 'Auto'], light: ['sun', 'Light'], dark: ['moon', 'Dark'] };
function paintThemeToggle() {
  const theme = document.documentElement.dataset.theme ?? '';
  const [glyph, label] = themes[theme] ?? themes[''];
  themeToggle.replaceChildren(icon(glyph), label);
  themeToggle.title = `Theme: ${label}. Click to change.`;
  themeToggle.setAttribute('aria-label', `Color theme: ${label}`);
}
themeToggle.addEventListener('click', () => {
  const order = ['', 'light', 'dark'];
  const next = order[(order.indexOf(document.documentElement.dataset.theme ?? '') + 1) % order.length];
  if (next) document.documentElement.dataset.theme = next;
  else delete document.documentElement.dataset.theme;
  try {
    if (next) localStorage.setItem('worklog-theme', next);
    else localStorage.removeItem('worklog-theme');
  } catch {}
  paintThemeToggle();
});
paintThemeToggle();

// Step between active days with the arrow keys when nothing interactive has focus.
document.addEventListener('keydown', event => {
  if (!snapshot || view !== 'date' || detail.open) return;
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  if (event.target.closest?.('input, textarea, select, [role="treeitem"], .sidebar')) return;
  const dates = [...byDay().keys()];
  const index = dates.indexOf(day);
  const next = dates[event.key === 'ArrowLeft' ? index + 1 : index - 1];
  if (!next) return;
  event.preventDefault();
  chooseDay(next, true);
});

function searchQuery(mode) {
  return searches[mode].trim().toLocaleLowerCase();
}

function matchesSearch(entry, query) {
  return !query || [
    entry.title, entry.preview, entry.projectName, entry.cwd, entry.id, sourceNames[entry.source ?? 'codex'],
    ...entry.files, ...(entry.promptTexts ?? []),
  ].some(value => value?.toLocaleLowerCase().includes(query));
}

function applySourceFilter() {
  const source = selectedSource();
  snapshot.sessions = source
    ? allSessions.filter(entry => (entry.source ?? 'codex') === source)
    : allSessions;
  projectTree = null;
  day ||= snapshot.today;
  if (view === 'date') applyFilter();
  else render();
}

sourceFilter.addEventListener('change', () => {
  if (snapshot) applySourceFilter();
});

function byDay() {
  const days = new Map();
  const query = searchQuery('date');
  for (const entry of snapshot.sessions) {
    if (!matchesSearch(entry, query)) continue;
    if (!days.has(entry.day)) days.set(entry.day, []);
    days.get(entry.day).push(entry);
  }
  return days;
}

function chooseDay(next, focus = false) {
  if (!next || next === day) return;
  day = next;
  if (tab === 'report') history.replaceState(null, '', '#report/' + day);
  render();
  if (focus) {
    main.querySelector('h1')?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
}

function applyFilter() {
  const dates = byDay();
  if (!dates.has(day)) {
    day = dates.keys().next().value || day;
  }
  render();
}

search.addEventListener('input', () => {
  if (!snapshot) return;
  const previous = searchQuery(view);
  searches[view] = search.value;
  if (view === 'date') {
    leaveReport();
    const next = searchQuery(view);
    if (!previous && next) savedDay = day;
    if (previous && !next && savedDay) day = savedDay;
    applyFilter();
  } else if (view === 'todo') {
    todoView.onQuery();
  } else {
    render();
  }
});

function clearSearch() {
  search.value = '';
  search.dispatchEvent(new Event('input'));
}

search.addEventListener('keydown', event => {
  if (event.key === 'Escape' && search.value) clearSearch();
});

const monthFormat = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' });
const calendarToggle = $('#calendar-toggle');
const calendarControls = $('#calendar-controls');
const calendarBack = button('calendar-step', 'Previous month with activity', 'left');
const calendarNext = button('calendar-step', 'Next month with activity', 'right');
calendarControls.append(calendarBack, calendarNext);
calendarToggle.append(icon('down'));

function expandCalendar(expanded) {
  calendarToggle.setAttribute('aria-expanded', String(expanded));
  $('#calendar-body').hidden = calendarControls.hidden = !expanded;
}
calendarToggle.addEventListener('click', () => expandCalendar($('#calendar-body').hidden));

let calendarMonth;
let calendarSelection;
function renderCalendar(totals) {
  const months = [...new Set([...totals.keys()].map(date => date.slice(0, 7)))].sort();
  if (calendarSelection !== day || !months.includes(calendarMonth)) {
    calendarMonth = day.slice(0, 7);
    calendarSelection = day;
  }
  const first = parseDay(calendarMonth + '-01');
  const monthName = monthFormat.format(first);
  $('#calendar-month').textContent = monthName;
  calendarToggle.setAttribute('aria-label', `Activity calendar for ${monthName}`);

  const previousMonth = months.findLast(month => month < calendarMonth);
  const nextMonth = months.find(month => month > calendarMonth);
  for (const [step, next] of [[calendarBack, previousMonth], [calendarNext, nextMonth]]) {
    step.disabled = !next;
    step.onclick = () => {
      calendarMonth = next;
      renderCalendar(totals);
      if (step.disabled) (step === calendarBack ? calendarNext : calendarBack).focus();
    };
  }

  const grid = $('#calendar-grid');
  grid.replaceChildren();
  for (const label of ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']) {
    const heading = el('span', 'calendar-weekday', label);
    heading.setAttribute('aria-hidden', 'true');
    grid.append(heading);
  }
  for (let index = 0; index < (first.getDay() + 6) % 7; index++) grid.append(el('span'));

  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const dates = Array.from({ length: last }, (_, index) => `${calendarMonth}-${String(index + 1).padStart(2, '0')}`);
  const peak = Math.max(1, ...dates.map(date => totals.get(date)?.tokens ?? 0));
  let activeDays = 0;
  let tokens = 0;
  for (const [index, date] of dates.entries()) {
    const data = totals.get(date);
    const cell = el(data ? 'button' : 'span', 'calendar-day', String(index + 1));
    if (data) {
      activeDays++;
      tokens += data.tokens;
      cell.type = 'button';
      cell.dataset.level = Math.max(1, Math.ceil(4 * data.tokens / peak));
      cell.title = data.label;
      cell.setAttribute('aria-label', data.label);
      if (date === day) cell.setAttribute('aria-current', 'date');
      cell.addEventListener('click', () => chooseDay(date, true));
    } else {
      cell.setAttribute('aria-hidden', 'true');
    }
    if (date === snapshot.today) cell.classList.add('is-today');
    grid.append(cell);
  }
  $('#calendar-stats').textContent = `${count(activeDays, 'active day')} · ${compact.format(tokens)} tokens`;
}

function renderDates(days) {
  const dates = $('#dates');
  const totals = new Map();
  dates.replaceChildren();
  for (const [date, entries] of days) {
    const today = date === snapshot.today;
    const dateText = today ? 'Today' : formatDay(date);
    const descriptor = date.slice(0, 4) !== snapshot.today.slice(0, 4) ? date.slice(0, 4)
      : today ? formatDay(date) : weekday.format(parseDay(date));
    const tokens = entries.reduce((sum, entry) => sum + entry.tokens.total, 0);
    const label = `${dayFormat.format(parseDay(date))}, ${date.slice(0, 4)} · ${count(entries.length, 'session')} · ${count(tokens, 'token')}${savedReports[date] ? ' · Report saved' : ''}`;
    totals.set(date, { tokens, label });
    const marker = el('span', 'date-report', icon('list'));
    marker.title = 'Daily report saved';
    marker.hidden = !savedReports[date];
    const item = el('button', 'date-item history-row',
      el('span', 'date-text', el('span', 'date-name', dateText), el('span', 'date-description', descriptor), marker),
      el('span', 'history-sessions', number.format(entries.length)),
      el('span', 'history-tokens', compact.format(tokens)));
    item.type = 'button';
    item.dataset.day = date;
    item.title = label;
    item.setAttribute('aria-label', label);
    if (date === day) item.setAttribute('aria-current', 'date');
    item.addEventListener('click', () => chooseDay(date, true));
    dates.append(item);
  }
  if (!days.size) dates.append(el('p', 'sidebar-empty', 'No matching dates'));
  renderCalendar(totals);
}

function metric(glyph, label, value, caption, title) {
  const tile = el('section', 'metric',
    el('div', 'metric-label', icon(glyph), el('span', '', label)),
    el('div', 'metric-value', value), el('div', 'metric-caption', caption));
  if (title) tile.title = title;
  return tile;
}

$('#project-period').addEventListener('change', () => {
  projectTree = null;
  render();
});

function combineSession(entries) {
  const slices = [...entries].sort((a, b) => a.start - b.start);
  const first = slices[0];
  const last = slices.at(-1);
  const summary = {
    ...last,
    start: first.start,
    firstDay: first.day,
    activityDays: slices.map(entry => entry.day),
    activeMs: 0,
    turns: 0,
    requests: 0,
    tokens: { input: 0, output: 0, total: 0 },
    files: [...new Set(slices.flatMap(entry => entry.files))].sort(),
  };
  for (const slice of slices) {
    summary.activeMs += slice.activeMs;
    summary.turns += slice.turns;
    summary.requests += slice.requests ?? 0;
    summary.tokens.input += slice.tokens.input;
    summary.tokens.output += slice.tokens.output;
    summary.tokens.total += slice.tokens.total;
  }
  summary.preview = slices.find(slice => slice.preview)?.preview ?? '';
  summary.model ||= slices.findLast(slice => slice.model)?.model ?? null;
  return summary;
}

function parentPath(cwd) {
  if (!cwd || cwd === '/') return '';
  const parent = cwd.slice(0, cwd.lastIndexOf('/')) || '/';
  const parts = parent.split('/').filter(Boolean);
  return parts.length > 3 ? `…/${parts.slice(-3).join('/')}` : parent;
}

function renderProjectList() {
  const list = $('#project-list');
  const hadFocus = list.contains(document.activeElement);
  const initial = !list.firstElementChild;
  const scrollTop = list.scrollTop;
  const visible = new Map();
  const lastActiveDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: zone });

  function focusItem(item, focus = true) {
    if (!item) return;
    const previous = visible.get(treeFocus);
    if (previous) previous.tabIndex = -1;
    treeFocus = item.dataset.cwd;
    item.tabIndex = 0;
    if (focus) item.focus({ preventScroll: true });
    if (!focus && !initial) return;
    const bounds = list.getBoundingClientRect();
    const row = item.firstElementChild.getBoundingClientRect();
    if (row.top < bounds.top) list.scrollTop += row.top - bounds.top;
    else if (row.bottom > bounds.bottom) list.scrollTop += row.bottom - bounds.bottom;
  }

  function branch(nodes, topLevel = false) {
    const group = el('ul', topLevel ? 'project-tree' : 'folder-children');
    group.setAttribute('role', topLevel ? 'tree' : 'group');
    if (topLevel) group.setAttribute('aria-label', 'Project folders');
    for (const node of nodes) {
      const hasChildren = node.children.length > 0;
      const expanded = expandedFolders.get(node.cwd) ?? topLevel;
      const toggle = el('span', 'folder-toggle', hasChildren ? icon(expanded ? 'down' : 'right') : null);
      if (hasChildren) toggle.title = expanded ? 'Collapse folder' : 'Expand folder';
      const name = el('span', 'folder-name', node.label);
      const stats = el('span', 'folder-stats', count(node.requests, 'request'), ' · ', compact.format(node.tokens) + ' tokens');
      const glyph = el('span', `folder-icon tone-${projectColor.get(node.cwd) ?? 'blue'}`, icon('folder'));
      const row = el('div', 'folder-row', toggle, glyph, el('span', 'folder-label', name, stats));
      const item = el('li', 'folder-item', row);
      item.dataset.cwd = node.cwd;
      item.title = `${node.cwd || node.name} · ${count(node.sessionCount, 'session')} · ${number.format(node.tokens)} tokens · Last active ${lastActiveDate.format(node.lastActive)}`;
      item.setAttribute('role', 'treeitem');
      item.setAttribute('aria-label', node.label + ', ' + stats.textContent);
      item.setAttribute('aria-selected', String(currentProject === node.cwd));
      item.tabIndex = -1;
      visible.set(node.cwd, item);
      if (hasChildren) item.setAttribute('aria-expanded', String(expanded));
      if (hasChildren && expanded) item.append(branch(node.children));
      function toggleBranch() {
        treeFocus = node.cwd;
        expandedFolders.set(node.cwd, !expanded);
        renderProjectList();
        list.querySelector('[tabindex="0"]')?.focus({ preventScroll: true });
      }
      function select() {
        focusItem(item);
        if (currentProject === node.cwd) return;
        currentProject = node.cwd;
        includeSubfolders = true;
        render();
        window.scrollTo(0, 0);
      }
      row.addEventListener('click', event => {
        if (hasChildren && toggle.contains(event.target)) toggleBranch();
        else select();
      });
      item.addEventListener('keydown', event => {
        if (event.target !== item) return;
        const items = [...visible.values()];
        const index = items.indexOf(item);
        switch (event.key) {
          case 'ArrowUp': focusItem(items[index - 1]); break;
          case 'ArrowDown': focusItem(items[index + 1]); break;
          case 'Home': focusItem(items[0]); break;
          case 'End': focusItem(items.at(-1)); break;
          case 'ArrowRight':
            if (hasChildren && !expanded) toggleBranch();
            else if (hasChildren) focusItem(visible.get(node.children[0].cwd));
            break;
          case 'ArrowLeft':
            if (hasChildren && expanded) toggleBranch();
            else if (node.parent) focusItem(visible.get(node.parent.cwd));
            break;
          case 'Enter':
          case ' ': select(); break;
          default: return;
        }
        event.preventDefault();
      });
      group.append(item);
    }
    return group;
  }
  list.replaceChildren(branch(projectTree.roots, true));
  list.scrollTop = scrollTop;
  focusItem(visible.get(treeFocus) ?? visible.get(currentProject) ?? visible.values().next().value, hadFocus);
  $('#project-count').textContent = number.format(histories.size);
}

function projectGroups(entries) {
  const groups = new Map();
  for (const entry of entries) {
    if (!groups.has(entry.cwd)) {
      groups.set(entry.cwd, {
        name: entry.projectName, cwd: entry.cwd, sessions: [], tokens: 0, color: projectColor.get(entry.cwd),
      });
    }
    const group = groups.get(entry.cwd);
    group.sessions.push(entry);
    group.tokens += entry.tokens.total;
  }
  const sorted = [...groups.values()].sort((a, b) =>
    b.tokens - a.tokens || b.sessions.length - a.sessions.length);
  // Folders that share a name get their parent folder as a prefix so lanes and cards stay distinct.
  const seen = new Map();
  for (const group of sorted) seen.set(group.name, (seen.get(group.name) ?? 0) + 1);
  for (const group of sorted) {
    if (seen.get(group.name) > 1 && group.cwd) group.name = group.cwd.split('/').filter(Boolean).slice(-2).join('/');
  }
  return sorted;
}

function distributionCard(title, unit, segments, list, badge) {
  segments.setAttribute('aria-hidden', 'true');
  return el('section', 'project-index',
    el('div', 'project-index-header',
      el('div', 'project-index-heading', el('h2', '', title), badge),
      el('p', 'project-index-caption', `Share of ${unit}`), segments), list);
}

function harnessLabel(source) {
  return source === 'claude' ? 'Claude' : sourceNames[source];
}

function harnessDistribution(entries) {
  const usage = new Map();
  let total = 0;
  for (const entry of entries) {
    const source = entry.source ?? 'codex';
    usage.set(source, (usage.get(source) ?? 0) + entry.tokens.total);
    total += entry.tokens.total;
  }
  const segments = el('div', 'segments harness-segments');
  const list = el('ul', 'harness-list');
  for (const [source, tokens] of [...usage].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
    const name = harnessLabel(source);
    const share = total ? percent.format(tokens / total) : '—';
    if (tokens) {
      const segment = el('span', `segment harness-${source}`);
      segment.style.flexGrow = tokens;
      segments.append(segment);
    }
    const amount = el('span', 'harness-amount', `${compact.format(tokens)} tokens`);
    amount.title = `${number.format(tokens)} tokens`;
    list.append(el('li', `harness-entry harness-${source}`, el('strong', '', name),
      amount, el('span', 'project-share', share)));
  }
  return distributionCard('Harnesses', 'tokens', segments, list);
}

function revealCard(card) {
  card.open = true;
  card.querySelector('summary').focus({ preventScroll: true });
  card.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

function hourLabel(hour) {
  return String(hour % 24).padStart(2, '0') + ':00';
}

// Gantt-style lanes: one per project, with each session's active bursts on the time-of-day axis.
function dayTimeline(groups, cards, rows) {
  const sessions = groups.flatMap((group, lane) => group.sessions.map(entry => ({
    entry, group, lane, segments: entry.segments?.length ? entry.segments : [[entry.start, entry.end]],
  })));
  if (!sessions.length) return null;
  const origin = dayStart(sessions[0].segments[0][0]);
  const hours = time => (time - origin) / 3_600_000;
  const now = Date.now();
  const today = day === snapshot.today;
  let first = Infinity;
  let last = -Infinity;
  for (const { segments } of sessions) {
    first = Math.min(first, hours(segments[0][0]));
    last = Math.max(last, hours(segments.at(-1)[1]));
  }
  if (today) last = Math.max(last, hours(now));
  let from = Math.max(0, Math.floor(first));
  let to = Math.min(24, Math.max(from + 1, Math.ceil(last + 1e-6)));
  while (to - from < 4 && (from > 0 || to < 24)) {
    if (to < 24) to++;
    if (to - from < 4 && from > 0) from--;
  }
  const span = to - from;
  const position = time => (hours(time) - from) / span * 100;

  const chart = el('div', 'tl-chart');
  chart.setAttribute('role', 'group');
  const step = span <= 8 ? 1 : span <= 16 ? 2 : 3;
  const axis = el('div', 'tl-axis');
  const grid = el('div', 'tl-grid');
  grid.style.setProperty('--lanes', groups.length);
  for (let hour = from; hour <= to; hour += step) {
    const left = `${(hour - from) / span * 100}%`;
    const tick = el('span', 'tl-tick', hourLabel(hour));
    tick.style.left = left;
    axis.append(tick);
    const line = el('span', 'tl-gridline');
    line.style.left = left;
    grid.append(line);
  }
  if (today && hours(now) >= from && hours(now) <= to) {
    const marker = el('span', 'tl-now');
    marker.style.left = `${position(now)}%`;
    marker.title = 'Now · ' + clock.format(now);
    grid.append(marker);
  }
  chart.append(el('span', 'tl-axis-spacer'), axis, grid);

  const tip = el('div', 'tl-tip');
  tip.hidden = true;
  for (const [lane, group] of groups.entries()) {
    const label = el('button', `tl-label tone-${group.color}`, el('span', 'tl-dot'), el('span', 'tl-name', group.name));
    label.type = 'button';
    label.title = `${group.cwd || group.name} · Jump to sessions`;
    label.style.gridRow = String(lane + 2);
    label.addEventListener('click', () => revealCard(cards[lane]));
    const track = el('div', `tl-lane tone-${group.color}`);
    track.style.gridRow = String(lane + 2);
    // Pack sessions into as few rows as possible without overlap.
    const ends = [];
    const laneSessions = sessions.filter(item => item.lane === lane)
      .sort((a, b) => a.segments[0][0] - b.segments[0][0]);
    for (const item of laneSessions) {
      const start = position(item.segments[0][0]);
      const end = Math.max(position(item.segments.at(-1)[1]), start + 0.6);
      let row = ends.findIndex(previous => previous + 0.8 < start);
      if (row < 0) row = ends.push(end) - 1;
      else ends[row] = end;
      const session = el('div', 'tl-session');
      session.style.top = `${row * 18 + 7}px`;
      if (end - start > 0.6) {
        const spanLine = el('span', 'tl-span');
        spanLine.style.left = `${start}%`;
        spanLine.style.width = `${end - start}%`;
        session.append(spanLine);
      }
      for (const [a, b] of item.segments) {
        const bar = el('span', 'tl-bar');
        bar.style.left = `${position(a)}%`;
        bar.style.width = `max(4px, ${position(b) - position(a)}%)`;
        session.append(bar);
      }
      session.addEventListener('mouseenter', () => {
        chart.classList.add('is-hovering');
        session.classList.add('is-hot');
        const { entry } = item;
        const tokens = entry.tokens.total ? `${compact.format(entry.tokens.total)} tokens` : 'No token usage';
        tip.replaceChildren(
          el('strong', '', entry.title),
          el('div', `tl-tip-row tone-${group.color}`, el('span', 'tl-dot'), `${group.name} · ${sourceNames[entry.source ?? 'codex']}`),
          el('div', 'tl-tip-row', `${timeRange(entry)} · ${duration(entry.activeMs)} active`),
          el('div', 'tl-tip-row', `${tokens} · ${count(entry.turns, 'prompt')}`),
          ...todoView.todosFor(entry).map(todo => el('div', 'tl-tip-row tl-tip-todo', icon(todo.status === 'done' ? 'check' : 'todo'), todo.title)));
        tip.hidden = false;
      });
      session.addEventListener('mouseleave', () => {
        chart.classList.remove('is-hovering');
        session.classList.remove('is-hot');
        tip.hidden = true;
      });
      session.addEventListener('mousemove', event => {
        const bounds = chart.parentElement.getBoundingClientRect();
        const x = event.clientX - bounds.left;
        const flip = x > bounds.width - 320;
        tip.style.left = `${flip ? x - tip.offsetWidth - 14 : x + 14}px`;
        tip.style.top = `${event.clientY - bounds.top + 16}px`;
      });
      session.addEventListener('click', () => {
        const row = rows.get(item.entry);
        tip.hidden = true;
        openDetail(item.entry, row);
      });
      track.append(session);
    }
    track.style.setProperty('--rows', Math.max(1, ends.length));
    chart.append(label, track);
  }
  const activeMs = sessions.reduce((sum, item) => sum + item.entry.activeMs, 0);
  chart.setAttribute('aria-label', `Timeline of ${count(sessions.length, 'session')} across ${count(groups.length, 'project')}, from ${hourLabel(from)} to ${hourLabel(to)}. The session list below has the same details.`);
  const card = el('section', 'timeline-card',
    el('div', 'card-heading', el('h2', '', 'Timeline'),
      el('span', 'card-caption', `${hourLabel(from)}–${hourLabel(to)} · ${duration(activeMs)} active · idle gaps over 10 min hidden`)),
    chart, tip);
  return card;
}

function projectIndex(groups, cards) {
  const hasTokens = groups.some(group => group.tokens > 0);
  const unit = hasTokens ? 'tokens' : 'sessions';
  const weight = group => hasTokens ? group.tokens : group.sessions.length;
  const total = groups.reduce((sum, group) => sum + weight(group), 0);
  const segments = el('div', 'segments');
  const index = el('ul', 'project-index-list');
  for (const [position, group] of groups.entries()) {
    const percent = Math.round(weight(group) / total * 100);
    if (weight(group)) {
      const segment = el('div', `segment tone-${group.color}`);
      segment.style.flexGrow = weight(group);
      segment.title = `${group.name} · ${percent}%`;
      segments.append(segment);
    }
    const location = parentPath(group.cwd);
    const jump = el('button', `project-jump tone-${group.color}`,
      el('span', 'project-jump-mark'),
      el('span', 'project-jump-label', el('strong', '', group.name),
        location ? el('span', 'project-jump-path', location) : null),
      el('span', 'project-share', `${percent}%`));
    jump.type = 'button';
    jump.title = group.cwd || group.name;
    jump.setAttribute('aria-label', `Jump to ${group.cwd || group.name} · ${percent}% of ${unit}`);
    jump.addEventListener('click', () => revealCard(cards[position]));
    index.append(el('li', '', jump));
  }
  return distributionCard('Projects', unit, segments, index, el('span', 'section-count', number.format(groups.length)));
}

// A session's todos, shown as a chip before the preview. The todo view lists sessions by todo, so it skips the chip.
const rowEntries = new WeakMap();
function paintSessionTodo(row) {
  const entry = rowEntries.get(row);
  const info = row.querySelector('.session-info');
  if (!entry || !info) return;
  let line = info.querySelector('.session-sub');
  line?.querySelector('.session-todo')?.remove();
  const todos = view === 'todo' ? [] : todoView.todosFor(entry);
  if (!todos.length) {
    if (line && !line.childElementCount) line.remove();
    return;
  }
  const [first] = todos;
  const chip = el('span', `session-todo${first.status === 'done' ? ' is-done' : ''}`,
    icon(first.status === 'done' ? 'check' : 'todo'), el('span', 'visually-hidden', 'Todo: '),
    el('span', 'session-todo-title', first.title), todos.length > 1 ? el('span', 'session-todo-more', '+' + (todos.length - 1)) : null);
  chip.title = todos.map(todo => `Todo: ${todo.title} · ${{ todo: 'To do', doing: 'In progress', done: 'Done' }[todo.status]}`).join('\n');
  if (!line) {
    line = el('span', 'session-sub');
    info.querySelector('.session-title').after(line);
  }
  line.prepend(chip);
}

function paintSessionTodos() {
  for (const row of main.querySelectorAll('.session-row')) paintSessionTodo(row);
}

function sessionRow(entry, peakTokens) {
  const label = el('span', 'session-title', entry.title);
  const trimmedTitle = entry.title.replace(/…$/, '').toLocaleLowerCase();
  const preview = entry.preview && (entry.source === 'pi' || !entry.preview.toLocaleLowerCase().startsWith(trimmedTitle))
    ? el('span', 'session-preview', entry.preview) : null;
  const fileInfo = entry.files.length ? el('span', 'row-file', icon('file'), count(entry.files.length, 'file')) : null;
  if (fileInfo) fileInfo.title = entry.files.join('\n');
  const tokens = entry.tokens.total;
  const tokenFill = tokens > 0 ? el('span', 'token-fill') : null;
  if (tokenFill) tokenFill.style.width = `${tokens / peakTokens * 100}%`;
  const tokenBar = peakTokens && tokens ? el('span', 'token-bar', tokenFill) : null;
  tokenBar?.setAttribute('aria-hidden', 'true');
  const usage = el('span', 'row-stat',
    el('span', tokens ? 'row-tokens' : 'row-tokens is-empty', tokens ? `${compact.format(tokens)} tokens` : 'No usage'), tokenBar);
  usage.title = tokens ? `${number.format(tokens)} tokens` : 'No token usage recorded';
  const time = el('span', 'row-time', entry.activityDays ? clock.format(entry.end) : timeRange(entry));
  if (entry.activityDays) time.title = 'Last recorded activity';
  const source = entry.source ?? 'codex';
  const session = el('button', `session-row tone-${projectColor.get(entry.cwd) ?? 'blue'}`,
    time, el('span', `row-source harness-${source}`, harnessLabel(source)),
    el('span', 'session-info', label, preview ? el('span', 'session-sub', preview) : null),
    fileInfo, usage,
    el('span', 'row-chevron', icon('right')));
  session.type = 'button';
  label.title = entry.title;
  rowEntries.set(session, entry);
  paintSessionTodo(session);
  session.addEventListener('click', () => openDetail(entry, session));
  return session;
}

function groupCard(group, peakTokens, rows) {
  const card = el('details', `project-card tone-${group.color}`);
  const key = `${day}/${group.cwd}`;
  card.open = !collapsed.has(key);
  card.addEventListener('toggle', () => {
    if (card.open) collapsed.delete(key);
    else collapsed.add(key);
  });
  const path = el('code', 'project-path', group.cwd || 'Working directory unavailable');
  path.title = group.cwd;
  const total = el('span', 'project-tokens', `${compact.format(group.tokens)} tokens`);
  total.title = `${number.format(group.tokens)} tokens`;
  const heading = el('summary', 'project-heading',
    el('span', 'project-glyph', icon('folder')),
    el('span', 'project-label', el('strong', '', group.name), path),
    el('span', 'project-totals', total, el('span', 'project-session-count', count(group.sessions.length, 'session'))),
    el('span', 'group-chevron', icon('down')));
  card.append(heading, el('div', 'sessions', ...group.sessions.map(entry => {
    const row = sessionRow(entry, peakTokens);
    rows?.set(entry, row);
    return row;
  })));
  return card;
}

function bulletParts(bullet) {
  if (typeof bullet === 'string') return { text: bullet, links: [] };
  return { text: bullet.text, links: (bullet.links ?? []).filter(url => /^https?:\/\//i.test(url)) };
}

function linkLabel(href) {
  const url = new URL(href);
  const github = url.hostname === 'github.com' && url.pathname.match(/^\/[^/]+\/([^/]+)\/(pull|issues|commit)\/([^/]+)/);
  if (github) {
    const kind = { pull: 'PR #', issues: 'Issue #', commit: 'Commit ' }[github[2]];
    const target = url.hash.startsWith('#discussion') ? ' · Comment' : url.hash.startsWith('#pullrequestreview') ? ' · Review'
      : /\/(changes|files)\/?$/.test(url.pathname) ? ' · Files' : '';
    return github[1] + ' · ' + kind + github[3].slice(0, 12) + target;
  }
  const source = url.hostname === 'github.com' && url.pathname.match(/^\/[^/]+\/([^/]+)\/(?:blob|tree)\/([^/]+)\/(.+)$/);
  if (source) {
    const file = decodeURIComponent(source[3]).split('/').filter(Boolean).pop();
    const ref = /^[0-9a-f]{12,}$/i.test(source[2]) ? source[2].slice(0, 7) : source[2];
    return source[1] + ' · ' + file + ' @ ' + ref;
  }
  const segments = url.pathname.split('/').filter(Boolean);
  const host = url.hostname.replace(/^www\./, '');
  if (!segments.length) return host;
  const tail = decodeURIComponent(segments.at(-1));
  const label = segments.length > 1 ? host + ' · ' + tail : host + '/' + tail;
  return label.length > 56 ? label.slice(0, 55) + '…' : label;
}

function reportProgress(job) {
  const card = el('section', 'report-notice working');
  const stages = ['Reading activity', 'Analyzing sessions', 'Writing report'];
  const stage = stages.indexOf(job.phase);
  const amount = stage === 0 ? job.read : job.analyzed;
  const status = stage >= 0 ? 'Step ' + (stage + 1) + ' of 3' : 'Please wait';
  const measure = stage === 0 || stage === 1 ? amount + ' / ' + job.total + ' sessions' : '';
  card.append(el('div', 'report-progress-line', el('span', 'spinner'), el('strong', '', job.phase + '…'), el('span', 'report-count', measure || status)));
  if (stage >= 0) {
    const steps = el('ol', 'report-steps');
    for (const [i, name] of ['Read activity', 'Analyze tasks', 'Write report'].entries()) {
      const item = el('li', i < stage ? 'done' : i === stage ? 'current' : '', name);
      if (i === stage) item.setAttribute('aria-current', 'step');
      steps.append(item);
    }
    const bar = el('progress', 'report-progress-bar');
    bar.setAttribute('aria-label', job.phase);
    bar.max = Math.max(1, job.total);
    if (stage < 2) bar.value = Math.min(bar.max, amount);
    card.append(bar, steps);
  }
  return card;
}

const kindInfo = {
  feature: { label: 'Feature', zh: '功能', glyph: 'sparkle' },
  fix: { label: 'Fix', zh: '修复', glyph: 'wrench' },
  review: { label: 'Review', zh: '评审', glyph: 'eye' },
  qa: { label: 'QA', zh: '测试', glyph: 'flask' },
  research: { label: 'Research', zh: '调研', glyph: 'bulb' },
  maintenance: { label: 'Maintenance', zh: '维护', glyph: 'sliders' },
  other: { label: 'Other', zh: '其他', glyph: 'dot' },
};
const statusInfo = { done: { label: 'Done', zh: '' }, in_progress: { label: 'In progress', zh: '进行中' }, blocked: { label: 'Blocked', zh: '受阻' } };
const reportPrefs = { filter: 'all', group: 'project', lang: 'zh' };
try {
  reportPrefs.group = localStorage.getItem('worklog-report-group') === 'kind' ? 'kind' : 'project';
  reportPrefs.lang = localStorage.getItem('worklog-report-lang') === 'en' ? 'en' : 'zh';
} catch {}
const reportLanguages = [['zh', '中文', 'zh-Hans'], ['en', 'English', 'en']];

// The report's texts in the chosen language. Project names stay as they are because they match
// projects to sessions; `label` is the name the page shows. Without a saved English version the
// report stays in Chinese.
function localizeReport(report, lang) {
  const english = lang === 'en' && Boolean(report.en);
  const text = (node, key) => english ? node.en?.[key] ?? node[key] : node[key];
  return {
    ...report, lang: english ? 'en' : 'zh', headline: text(report, 'headline'),
    projects: report.projects.map(project => ({ ...project, label: text(project, 'name'), summary: text(project, 'summary'),
      items: project.items.map(item => ({ ...item, title: text(item, 'title'), detail: text(item, 'detail') })) })),
    followUps: report.followUps.map(followUp => ({ ...followUp, text: text(followUp, 'text'), project: text(followUp, 'project') })),
  };
}

// Reports saved before typed items existed render as plain items.
function normalizeReport(report) {
  if (report.version >= 3) return report;
  return { ...report, legacy: true, headline: '', followUps: [], projects: (report.projects ?? []).map(project => {
    const parts = project.name.split('/').filter(Boolean);
    return { name: parts.at(-1) ?? project.name, repository: parts.length > 1 ? project.name : '', summary: '',
      items: project.bullets.map(raw => ({ kind: 'other', status: null, title: bulletParts(raw).text, detail: '', links: bulletParts(raw).links })) };
  }) };
}

function reportTone(project) {
  const key = value => value?.toLocaleLowerCase().replace(/[-_\s]+/g, '-');
  const names = new Set([project.name, project.repository?.split('/').pop()].filter(Boolean).map(key));
  const match = allSessions.find(entry => entry.day === reportStateDay && names.has(key(entry.projectName)));
  return match ? projectColor.get(match.cwd) : null;
}

// `report` is localized: Markdown follows the language on screen.
function reportMarkdown(report, date, coverage, partial) {
  const english = report.lang === 'en';
  const links = item => item.links.map(url => ' [' + linkLabel(url) + '](<' + url + '>)').join('');
  const line = english
    ? item => '- [' + kindInfo[item.kind].label + '] ' + item.title + (item.detail ? ': ' + item.detail : '')
      + (item.status && item.status !== 'done' ? ' (' + statusInfo[item.status].label.toLowerCase() + ')' : '') + links(item)
    : item => '- 【' + kindInfo[item.kind].zh + '】' + item.title + (item.detail ? '：' + item.detail : '')
      + (statusInfo[item.status]?.zh ? '（' + statusInfo[item.status].zh + '）' : '') + links(item);
  const parts = ['# ' + date + (english ? ' daily report' : ' 日报')];
  if (report.headline) parts.push('> ' + report.headline);
  if (partial) parts.push('Partial report · ' + coverage);
  for (const project of report.projects) {
    const intro = [project.repository && '`' + project.repository + '`', project.summary].filter(Boolean).join(' — ');
    parts.push('## ' + project.label + (intro ? '\n' + intro : '') + '\n' + project.items.map(line).join('\n'));
  }
  const separator = english ? ': ' : '：';
  if (report.followUps.length) parts.push((english ? '## Follow-ups\n' : '## 待跟进\n')
    + report.followUps.map(f => '- ' + (f.project ? f.project + separator : '') + f.text).join('\n'));
  return parts.join('\n\n');
}

// The todos an item advances, as a chip that opens the first one. Deleted todos are left out.
function reportTodoChip(refs) {
  const todos = (refs ?? []).map(ref => todoView.todo(ref.id)).filter(Boolean)
    .sort((a, b) => (a.status === 'done') - (b.status === 'done'));
  if (!todos.length) return null;
  const [first] = todos;
  const chip = el('button', `report-todo session-todo${first.status === 'done' ? ' is-done' : ''}`,
    icon(first.status === 'done' ? 'check' : 'todo'), el('span', 'visually-hidden', 'Todo: '),
    el('span', 'session-todo-title', first.title), todos.length > 1 ? el('span', 'session-todo-more', '+' + (todos.length - 1)) : null);
  chip.type = 'button';
  chip.title = todos.map(todo => `Todo: ${todo.title} · ${{ todo: 'To do', doing: 'In progress', done: 'Done' }[todo.status]}`).join('\n');
  chip.addEventListener('click', () => openTodo(first.id));
  return chip;
}

function linkChips(links, lead = null) {
  if (!links.length && !lead) return null;
  const list = el('div', 'report-links', lead);
  for (const url of links) {
    const link = el('a', '', icon(/github\.com\/[^/]+\/[^/]+\/(?:blob|tree)\//.test(url) ? 'file' : 'link'), linkLabel(url));
    link.href = url;
    link.title = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    list.append(link);
  }
  return list;
}

function statusMark(status) {
  const info = statusInfo[status];
  if (!info) return el('span', 'item-status is-none');
  const mark = el('span', `item-status is-${status}`, status === 'done' ? icon('check') : status === 'blocked' ? icon('alert') : null);
  mark.title = info.label;
  mark.setAttribute('role', 'img');
  mark.setAttribute('aria-label', info.label);
  return mark;
}

function kindChip(kind) {
  const info = kindInfo[kind] ?? kindInfo.other;
  return el('span', `kind-chip kind-${kind}`, icon(info.glyph), info.label);
}

function reportItem(item, context) {
  const tag = context.project
    ? el('span', `item-project tone-${context.project.tone ?? 'none'}`, el('span', 'tl-dot'), context.project.label)
    : item.status === null ? null : kindChip(item.kind);
  return el('li', `report-item is-${item.status ?? 'none'}`, statusMark(item.status),
    el('div', 'report-item-body',
      el('div', 'report-item-title', el('span', '', item.title), tag),
      item.detail ? el('p', 'report-item-detail', item.detail) : null,
      linkChips(item.links, reportTodoChip(item.todos))));
}

function reportGroups(report) {
  const filter = reportPrefs.filter;
  const keep = item => filter === 'all' || item.kind === filter;
  const projects = report.projects.map(project => ({ ...project, tone: reportTone(project) }));
  const cards = [];
  if (reportPrefs.group === 'kind' && !report.legacy) {
    for (const kind of Object.keys(kindInfo)) {
      const entries = projects.flatMap(project => project.items.filter(item => item.kind === kind && keep(item)).map(item => ({ item, project })));
      if (!entries.length) continue;
      const card = el('section', 'report-project project-card',
        el('header', 'project-heading',
          el('span', `project-glyph kind-glyph kind-${kind}`, icon(kindInfo[kind].glyph)),
          el('span', 'project-label', el('strong', '', kindInfo[kind].label)),
          el('span', 'section-count', count(entries.length, 'item'))),
        el('ul', 'report-items', ...entries.map(({ item, project }) => reportItem(item, { project }))));
      cards.push(card);
    }
  } else {
    for (const project of projects) {
      const items = project.items.filter(keep);
      if (!items.length) continue;
      const heading = el('header', 'project-heading',
        el('span', 'project-glyph', icon('folder')),
        el('span', 'project-label', el('strong', '', project.label), project.repository ? el('code', 'project-path', project.repository) : null),
        el('span', 'section-count', count(items.length, 'item')));
      heading.tabIndex = -1;
      const card = el('section', `report-project project-card${project.tone ? ' tone-' + project.tone : ''}`, heading,
        project.summary ? el('p', 'report-project-summary', project.summary) : null,
        el('ul', 'report-items', ...items.map(item => reportItem(item, {}))));
      card.dataset.project = project.name;
      cards.push(card);
    }
  }
  cards.forEach((card, index) => card.style.setProperty('--i', index));
  return cards;
}

function paintReportGroups(report) {
  const groups = document.getElementById('report-groups');
  if (!groups) return;
  const cards = reportGroups(report);
  groups.replaceChildren(...cards);
  if (!cards.length) groups.append(el('section', 'empty', el('span', 'empty-icon', icon('list')),
    el('h2', '', report.projects.length ? 'No items of this type' : 'Nothing to report'),
    el('p', '', report.projects.length ? 'Choose another type to see more of the day.' : 'No substantive tasks were recorded on this day.')));
  for (const chip of document.querySelectorAll('.kind-filter button')) chip.setAttribute('aria-pressed', String(chip.dataset.kind === reportPrefs.filter));
  for (const option of document.querySelectorAll('.group-toggle button[data-group]')) option.setAttribute('aria-pressed', String(option.dataset.group === reportPrefs.group));
  const index = document.getElementById('report-index');
  if (index) index.hidden = reportPrefs.group !== 'project' || !report.projects.length;
}

function reportOverview(report, pending) {
  const items = report.projects.flatMap(project => project.items);
  const tally = key => items.filter(item => item.status === key).length;
  const stats = el('div', 'report-stats',
    el('span', '', el('strong', '', number.format(report.projects.length)), report.projects.length === 1 ? ' project' : ' projects'),
    el('span', '', el('strong', '', number.format(items.length)), items.length === 1 ? ' item' : ' items'));
  if (!report.legacy) {
    for (const status of Object.keys(statusInfo)) {
      if (tally(status)) stats.append(el('span', `report-stat is-${status}`, statusMark(status), el('strong', '', number.format(tally(status))), ' ' + statusInfo[status].label.toLowerCase()));
    }
  }
  const card = el('section', 'report-overview');
  if (report.headline) card.append(el('p', 'report-headline', report.headline));
  const languages = el('div', 'group-toggle lang-toggle');
  languages.setAttribute('role', 'group');
  languages.setAttribute('aria-label', 'Report language');
  for (const [lang, label, tag] of reportLanguages) {
    const option = el('button', '', label);
    option.type = 'button';
    option.lang = tag;
    option.dataset.lang = lang;
    option.setAttribute('aria-pressed', String(reportPrefs.lang === lang));
    option.addEventListener('click', () => {
      if (reportPrefs.lang === lang) return;
      reportPrefs.lang = lang;
      try { localStorage.setItem('worklog-report-lang', lang); } catch {}
      paintReport(reportState);
      document.querySelector(`.lang-toggle button[data-lang="${lang}"]`)?.focus();
    });
    languages.append(option);
  }
  const controls = el('div', 'report-view-controls', languages);
  const summaryRow = el('div', 'report-summary-row', stats, controls);
  card.append(summaryRow);
  if (reportPrefs.lang === 'en' && report.lang !== 'en' && !pending) {
    card.append(el('p', 'report-legacy', 'No English version was saved with this report. Regenerate to add one.'));
  }
  if (!report.legacy && items.length) {
    const kindsPresent = Object.keys(kindInfo).filter(kind => items.some(item => item.kind === kind));
    if (!kindsPresent.includes(reportPrefs.filter)) reportPrefs.filter = 'all';
    const filter = el('div', 'kind-filter');
    filter.setAttribute('role', 'group');
    filter.setAttribute('aria-label', 'Filter by type');
    for (const kind of ['all', ...kindsPresent]) {
      const chip = el('button', '', kind === 'all' ? null : icon(kindInfo[kind].glyph), kind === 'all' ? 'All' : kindInfo[kind].label,
        el('span', 'chip-count', number.format(kind === 'all' ? items.length : items.filter(item => item.kind === kind).length)));
      chip.type = 'button';
      chip.dataset.kind = kind;
      chip.addEventListener('click', () => {
        reportPrefs.filter = kind;
        paintReportGroups(report);
      });
      filter.append(chip);
    }
    const toggle = el('div', 'group-toggle');
    toggle.setAttribute('role', 'group');
    toggle.setAttribute('aria-label', 'Group items');
    for (const [group, label, glyph] of [['project', 'Projects', 'folder'], ['kind', 'Types', 'layers']]) {
      const option = el('button', '', icon(glyph), label);
      option.type = 'button';
      option.dataset.group = group;
      option.addEventListener('click', () => {
        reportPrefs.group = group;
        try { localStorage.setItem('worklog-report-group', group); } catch {}
        paintReportGroups(report);
      });
      toggle.append(option);
    }
    controls.append(toggle);
    card.append(el('div', 'report-toolbar', filter));
  }
  if (report.legacy && !pending) card.append(el('p', 'report-legacy', 'Saved in an earlier format. Regenerate to add types, statuses and follow-ups.'));
  return card;
}

function nightlyNote(nightly) {
  if (!nightly) return null;
  return el('p', 'report-nightly', icon('moon'), nightly.enabled
    ? `Nightly: the previous day is generated automatically after ${nightly.at}.`
    : 'Nightly generation is off.');
}

function paintReport(state) {
  const status = document.getElementById('report-status');
  if (!status) return;
  const body = $('#report-body');
  const meta = $('#report-meta');
  const index = $('#report-index');
  const followCard = $('#report-follow');
  const { total, progress, stale, error, nightly } = state;
  const report = state.report && localizeReport(normalizeReport(state.report), reportPrefs.lang);
  const date = activeReportDay;
  const pending = Boolean(progress);
  const runButton = label => {
    const run = el('button', 'report-run', icon('list'), pending ? 'Generating…' : label);
    run.type = 'button';
    run.disabled = pending;
    run.addEventListener('click', () => loadReport(date, report ? 'regenerate' : 'generate'));
    return run;
  };

  status.replaceChildren();
  if (progress) status.append(reportProgress(progress));
  if (error) {
    const retry = el('button', 'report-copy', 'Try again');
    retry.type = 'button';
    retry.addEventListener('click', () => loadReport(date));
    status.append(el('div', 'report-error', el('span', '', error), retry));
  }
  body.replaceChildren();
  meta.replaceChildren();
  index.replaceChildren();
  index.hidden = true;
  followCard.replaceChildren();
  followCard.hidden = true;

  if (!report) {
    meta.append(
      el('div', 'report-status-line', el('span', 'report-saved is-none', pending ? 'Generating' : total == null ? 'Checking…' : 'Not generated')),
      el('p', 'report-about', 'Summarizes the whole local day across projects and agents, in Chinese and English, with linked todos as context. Generating sends short excerpts of sessions and their todos to OpenRouter; opening a saved report does not.'),
      nightlyNote(nightly));
    if (!pending && total != null) {
      body.append(el('section', 'empty report-empty',
        el('span', 'empty-icon', icon('list')),
        el('h2', '', total ? 'No report for this day yet' : 'No sessions on this date'),
        el('p', '', total ? `${count(total, 'session')} available to summarize by project.` : 'Choose another day with activity.'),
        total ? runButton('Generate report') : null));
    }
    return;
  }

  const partial = report.analyzed / report.total < 0.9;
  const saved = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: zone }).format(new Date(report.generated));
  const coverage = report.analyzed + ' of ' + report.total + ' sessions analyzed';
  const copy = el('button', 'report-copy', icon('copy'), 'Copy Markdown');
  copy.type = 'button';
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(reportMarkdown(report, date, coverage, partial));
      copy.replaceChildren(icon('check'), 'Copied');
    } catch { copy.replaceChildren(icon('copy'), 'Copy unavailable'); }
    setTimeout(() => copy.replaceChildren(icon('copy'), 'Copy Markdown'), 1800);
  });
  const fact = (term, value) => el('div', '', el('dt', '', term), el('dd', '', value));
  const { input, output, cost } = report.usage;
  meta.append(
    el('div', 'report-status-line',
      el('span', partial ? 'report-saved is-partial' : 'report-saved', partial ? 'Partial report' : 'Saved'),
      report.trigger === 'nightly' ? el('span', 'report-trigger', icon('moon'), 'Nightly') : null,
      stale && !pending ? el('span', 'report-changed', 'Update available') : null),
    el('dl', 'report-facts',
      fact('Generated', saved),
      fact('Coverage', `${report.analyzed} of ${count(report.total, 'session')}`)),
    el('div', 'report-actions', copy, runButton('Regenerate')),
    nightlyNote(nightly),
    el('p', 'report-cost', report.model.split('/').pop() + ' · ' + compact.format(input) + ' in · ' + compact.format(output) + ' out · $' + cost.toFixed(4)));

  const groups = el('div', 'report-groups');
  groups.id = 'report-groups';
  body.append(reportOverview(report, pending), groups);

  if (report.followUps.length) {
    followCard.append(el('div', 'project-index-header',
      el('div', 'project-index-heading', el('h2', '', 'Follow-ups'), el('span', 'section-count', number.format(report.followUps.length))),
      el('p', 'project-index-caption', 'Open questions and next steps left in the logs')),
    el('ul', 'follow-list', ...report.followUps.map(item => el('li', '', el('span', 'follow-mark'),
      el('div', '', el('p', '', item.text), item.project ? el('span', 'follow-project', item.project) : null)))));
    followCard.hidden = false;
  }

  if (report.projects.length) {
    const jumps = el('ul', 'project-index-list');
    for (const project of report.projects) {
      const tone = reportTone(project);
      const jump = el('button', `project-jump${tone ? ' tone-' + tone : ''}`,
        el('span', 'project-jump-mark'),
        el('span', 'project-jump-label', el('strong', '', project.label), project.repository ? el('span', 'project-jump-path', project.repository) : null),
        el('span', 'project-share', number.format(project.items.length)));
      jump.type = 'button';
      jump.title = project.repository || project.label;
      jump.addEventListener('click', () => {
        if (reportPrefs.filter !== 'all') {
          reportPrefs.filter = 'all';
          paintReportGroups(report);
        }
        const card = [...document.querySelectorAll('#report-groups .report-project')].find(node => node.dataset.project === project.name);
        if (!card) return;
        card.querySelector('.project-heading').focus({ preventScroll: true });
        card.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      });
      jumps.append(el('li', '', jump));
    }
    index.append(el('div', 'project-index-header',
      el('div', 'project-index-heading', el('h2', '', 'Projects'), el('span', 'section-count', number.format(report.projects.length))),
      el('p', 'project-index-caption', 'Items per project')), jumps);
  }
  paintReportGroups(report);
}

async function loadReport(date, action) {
  const request = ++reportRequest;
  clearTimeout(reportTimer);
  reportTimer = null;
  if (action) paintReport({ ...reportState, error: null, progress: { phase: 'Starting generation' } });
  try {
    const url = '/api/daily-report?day=' + date + (action === 'regenerate' ? '&regenerate=1' : '');
    const response = await fetch(url, { method: action ? 'POST' : 'GET' });
    if (!response.ok) throw new Error();
    const state = await response.json();
    if (request !== reportRequest || activeReportDay !== date) return;
    reportLoadedAt = Date.now();
    rememberAvailability(date, state);
    if (JSON.stringify(state) === JSON.stringify(reportState) && !action) {
      // Unchanged: keep the page as it is so focus and selection survive polling.
    } else if (reportState?.progress && state.progress && state.report?.generated === reportState.report?.generated) {
      $('#report-status').replaceChildren(reportProgress(state.progress));
    } else paintReport(state);
    reportState = state;
    if (state.progress) reportTimer = setTimeout(() => loadReport(date), 1200);
  } catch {
    if (request !== reportRequest) return;
    paintReport({ ...reportState, progress: null, error: 'Could not load the latest report status.' });
  }
}

function showReport(date) {
  if (reportStateDay !== date || !reportState) {
    stopReport();
    reportState = null;
    reportStateDay = date;
    reportPrefs.filter = 'all';
    paintReport({ progress: { phase: 'Opening report' } });
    loadReport(date);
    return;
  }
  paintReport(reportState);
  if (!reportTimer && (reportState.progress || Date.now() - reportLoadedAt > 10_000)) loadReport(date);
}

function reportView() {
  const status = el('div', '');
  status.id = 'report-status';
  status.setAttribute('aria-live', 'polite');
  const body = el('div', 'report-body');
  body.id = 'report-body';
  const meta = el('div', 'report-card-body');
  meta.id = 'report-meta';
  const index = el('section', 'project-index');
  index.id = 'report-index';
  index.hidden = true;
  const follow = el('section', 'project-index report-follow');
  follow.id = 'report-follow';
  follow.hidden = true;
  const summary = el('section', 'project-index',
    el('div', 'project-index-header', el('div', 'project-index-heading', el('h2', '', 'Daily report')),
      el('p', 'project-index-caption', `${zone.replaceAll('_', ' ')} · All projects and agents`)),
    meta);
  const rail = el('aside', 'activity-rail', summary, follow, index);
  rail.setAttribute('aria-label', 'Report details');
  return el('div', 'activity-layout report-layout', el('section', 'report-main', status, body), rail);
}

function sessionMetrics(entries, caption, includeActiveTime = false) {
  const totals = entries.reduce((sum, entry) => {
    sum.activeMs += entry.activeMs;
    sum.input += entry.tokens.input;
    sum.output += entry.tokens.output;
    sum.tokens += entry.tokens.total;
    return sum;
  }, { activeMs: 0, input: 0, output: 0, tokens: 0 });
  const uniqueFiles = new Set(entries.flatMap(entry => entry.files.map(file =>
    file.startsWith('/') ? file : `${entry.cwd}/${file}`))).size;
  const tiles = [
    metric('layers', 'Sessions', number.format(entries.length), caption),
    metric('tokens', 'Tokens', compact.format(totals.tokens), `${compact.format(totals.input)} in · ${compact.format(totals.output)} out`,
      `${number.format(totals.input)} input · ${number.format(totals.output)} output · ${number.format(totals.tokens)} total`),
    metric('file', 'Changed files', number.format(uniqueFiles), 'From recorded edits',
      'Counts unique paths reported by successful file-edit tools. Shell edits may be absent.'),
  ];
  if (includeActiveTime) {
    tiles.push(metric('clock', 'Active time', duration(totals.activeMs), 'Approximate',
      'Adds activity within each session. Gaps over 10 minutes are excluded. Sessions can overlap.'));
  } else {
    const requests = entries.reduce((sum, entry) => sum + entry.requests, 0);
    tiles.splice(1, 0, metric('activity', 'Requests', number.format(requests), 'Recorded model calls',
      'Counts model requests with usage recorded in the selected period.'));
  }
  return el('div', 'metrics', ...tiles);
}

function emptyView(glyph, heading, message, clearLabel, onClear) {
  const empty = el('section', 'empty',
    el('span', 'empty-icon', icon(glyph)), el('h2', '', heading), el('p', '', message));
  if (onClear) {
    const clear = el('button', 'plain-button', clearLabel);
    clear.type = 'button';
    clear.addEventListener('click', onClear);
    empty.append(clear);
  }
  return empty;
}

function dateView() {
  const days = byDay();
  renderDates(days);
  const entries = days.get(day) || [];
  const groups = projectGroups(entries);
  const dateTitle = dayFormat.format(parseDay(day));
  const title = el('h1', '', dateTitle);
  title.tabIndex = -1;
  const zoneLabel = zone.replaceAll('_', ' ');
  const year = parseDay(day).getFullYear();
  const isToday = day === snapshot.today;
  const dates = [...days.keys()];
  const index = dates.indexOf(day);
  const stepper = el('div', 'day-stepper');
  if (!isToday && days.has(snapshot.today)) {
    const todayButton = el('button', 'today-button', 'Today');
    todayButton.type = 'button';
    todayButton.addEventListener('click', () => chooseDay(snapshot.today, true));
    stepper.append(todayButton);
  }
  for (const [glyph, label, target] of [['left', 'Previous active day (←)', dates[index + 1]], ['right', 'Next active day (→)', index > 0 ? dates[index - 1] : null]]) {
    const step = button('step-button', label, glyph);
    step.disabled = !target;
    step.addEventListener('click', () => chooseDay(target, true));
    stepper.append(step);
  }
  const eyebrow = el('p', 'eyebrow', isToday ? el('strong', '', 'Today') : String(year), ' · ' + zoneLabel);
  const heading = el('section', 'day-heading', el('div', '', eyebrow, title), stepper);
  const tabs = el('nav', 'day-tabs');
  tabs.setAttribute('aria-label', 'Day views');
  const badge = el('span', '');
  badge.id = 'report-availability';
  for (const [key, glyph, label] of [['activity', 'activity', 'Activity'], ['report', 'list', 'Daily report']]) {
    const control = el('button', 'day-tab', icon(glyph), label, key === 'report' ? badge : null);
    control.type = 'button';
    if (tab === key) control.setAttribute('aria-current', 'page');
    control.addEventListener('click', () => setTab(key));
    tabs.append(control);
  }
  if (tab === 'report') return [heading, tabs, reportView()];
  const nodes = [heading, tabs];

  if (entries.length) {
    nodes.push(sessionMetrics(entries, `Across ${count(groups.length, 'project')}`, true));
    const peakTokens = snapshot.sessions.reduce((peak, entry) =>
      entry.day === day ? Math.max(peak, entry.tokens.total) : peak, 0);
    const rows = new Map();
    const cards = groups.map(group => groupCard(group, peakTokens, rows));
    nodes.push(dayTimeline(groups, cards, rows));
    const timeline = el('section', 'timeline',
      el('h2', 'timeline-heading', 'Sessions', el('span', 'section-count', number.format(entries.length))),
      ...cards);
    const rail = el('aside', 'activity-rail', harnessDistribution(entries), projectIndex(groups, cards));
    rail.setAttribute('aria-label', 'Daily overview');
    nodes.push(el('div', 'activity-layout', timeline, rail));
  } else {
    nodes.push(searchQuery('date')
      ? emptyView('search', 'No matching sessions', 'Try a different search.', 'Clear search', () => {
        clearSearch();
        search.focus();
      })
      : emptyView('calendar', 'No activity yet', 'Sessions appear here when the selected agents record local activity.'));
  }
  return nodes;
}

function projectView() {
  const days = Number($('#project-period input:checked').value);
  if (!projectTree) {
    histories = indexProjects(recentProjectEntries(snapshot.sessions, snapshot.today, days));
    projectTree = indexProjectTree(histories);
  }
  if (!projectTree.byPath.has(currentProject)) {
    currentProject = histories.keys().next().value;
    includeSubfolders = true;
    treeFocus = currentProject;
    for (let parent = projectTree.byPath.get(currentProject)?.parent; parent; parent = parent.parent) {
      expandedFolders.set(parent.cwd, true);
    }
  }
  renderProjectList();
  const folder = projectTree.byPath.get(currentProject);
  if (!folder) return [emptyView('folder', days === 1 ? 'No project activity today' : `No project activity in the last ${days} days`,
    'Choose another activity window or agent to explore more sessions.')];

  const title = el('h1', '', folder.name);
  title.tabIndex = -1;
  const tone = `tone-${projectColor.get(folder.cwd) ?? 'blue'}`;
  const heading = el('section', `project-page-heading ${tone}`,
    el('span', 'project-glyph', icon('folder')),
    el('div', 'project-page-title', el('p', 'eyebrow', `Project · Last ${count(days, 'day')}`), title, el('code', 'project-path', folder.cwd || 'Working directory unavailable')),
    folder.history ? ghosttyAction(folder.cwd) : null);

  const nodes = [heading];
  const withChildren = folder.children.length > 0 && (!folder.history || includeSubfolders);
  if (folder.children.length) {
    const scope = el('div', 'folder-scope');
    if (folder.history) {
      const toggle = el('input', '');
      toggle.type = 'checkbox';
      toggle.checked = includeSubfolders;
      toggle.addEventListener('change', () => {
        includeSubfolders = toggle.checked;
        render();
        main.querySelector('.folder-scope input').focus({ preventScroll: true });
      });
      scope.append(el('label', '', toggle, 'Include subfolders'));
    }
    const directories = withChildren ? folder.histories.length : 1;
    scope.append(el('span', '', number.format(directories) + (directories === 1 ? ' working directory' : ' working directories')));
    nodes.push(scope);
  }
  const query = searchQuery('project');
  const recent = [];
  const sessions = folderSessions(folder, withChildren);
  let peakTokens = 0;
  for (const slices of sessions.values()) {
    const entry = combineSession(slices);
    peakTokens = Math.max(peakTokens, entry.tokens.total);
    if (slices.some(slice => matchesSearch(slice, query))) recent.push(entry);
  }
  recent.sort((a, b) => b.end - a.end);

  if (!recent.length) {
    return [...nodes,
      emptyView('search', 'No matching sessions', 'Try a different search in this folder.', 'Clear search', () => {
        clearSearch();
        search.focus();
      })];
  }

  const dates = new Map();
  for (const entry of recent) {
    if (!dates.has(entry.day)) dates.set(entry.day, []);
    dates.get(entry.day).push(entry);
  }
  const activeDays = new Set(recent.flatMap(entry => entry.activityDays)).size;
  const metrics = sessionMetrics(recent, query ? `Of ${count(sessions.size, 'session')}` : `Across ${count(activeDays, 'day')}`);
  const timeline = el('section', `timeline project-timeline ${tone}`,
    el('h2', 'timeline-heading', 'Recent sessions', el('span', 'section-count', number.format(recent.length))));
  for (const [date, entries] of dates) {
    const label = date === snapshot.today ? `Today · ${formatDay(date)}` : dayFormat.format(parseDay(date));
    const year = date.slice(0, 4) !== snapshot.today.slice(0, 4) ? `, ${date.slice(0, 4)}` : '';
    timeline.append(el('section', 'project-day',
      el('div', 'project-day-heading',
        el('h3', '', label + year), el('span', 'muted', count(entries.length, 'session'))),
      ...entries.map(entry => {
        const row = sessionRow(entry, peakTokens);
        if (withChildren) {
          const location = entry.cwd === folder.cwd ? '.' : entry.cwd.slice(folder.cwd === '/' ? 1 : folder.cwd.length + 1);
          const path = el('span', 'session-folder', icon('folder'), location);
          path.title = entry.cwd;
          row.querySelector('.session-info').append(path);
        }
        return row;
      })));
  }
  const rail = el('aside', 'activity-rail', harnessDistribution(recent));
  rail.setAttribute('aria-label', 'Project overview');
  return [...nodes, metrics, el('div', 'activity-layout', timeline, rail)];
}

function render() {
  const byProject = view === 'project';
  const byTodo = view === 'todo';
  if (view !== 'date') leaveReport();
  activeReportDay = view === 'date' && tab === 'report' ? day : null;
  if (!activeReportDay) stopReport();
  for (const control of viewButtons) {
    control.setAttribute('aria-pressed', String(control.dataset.view === view));
  }
  $('#history').hidden = view !== 'date';
  $('#project-history').hidden = !byProject;
  $('#todo-history').hidden = !byTodo;
  const viewLabel = byTodo ? (todoView.isMap() ? 'Todos · Map' : 'Todos') : byProject ? 'Project history' : activeReportDay ? 'Daily report' : 'Daily activity';
  $('#view-label').textContent = viewLabel;
  document.title = activeReportDay ? `Worklog · Daily report · ${day}` : `Worklog · ${viewLabel}`;
  $('#bar-icon').replaceChildren(icon(byTodo ? 'todo' : byProject ? 'folder' : activeReportDay ? 'list' : 'activity'));
  search.placeholder = byTodo ? 'Search todos…' : byProject ? 'Search this folder…' : 'Search sessions and prompts…';
  search.setAttribute('aria-label', byTodo ? 'Search todo titles, notes and folders' : byProject ? 'Search sessions and prompts in this folder' : 'Search sessions and prompts');
  const nodes = byTodo ? todoView.render() : byProject ? projectView() : dateView();
  if (snapshot.unreadable) {
    nodes.push(el('p', 'read-note', `${count(snapshot.unreadable, 'log')} could not be read.`));
  }
  main.setAttribute('aria-busy', 'false');
  main.classList.toggle('is-map', byTodo && todoView.isMap());
  main.replaceChildren(...nodes);
  if (byTodo) todoView.afterRender();
  if (view === 'date') {
    paintAvailability();
    updateAvailability(day);
  }
  if (activeReportDay) showReport(day);
}

function shellWord(value) {
  return /^[a-zA-Z0-9_./-]+$/.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`;
}

function resumePanel(entry) {
  const cwd = entry.cwd && shellWord(entry.cwd);
  const id = shellWord(entry.id);
  let resume;
  if (entry.source === 'claude' || entry.source === 'pi') {
    const invocation = entry.source === 'claude' ? `claude --resume ${id}` : `pi --session ${shellWord(entry.sessionFile || entry.id)}`;
    resume = cwd ? `cd -- ${cwd} && ${invocation}` : invocation;
  } else {
    resume = `codex resume ${cwd ? `--cd=${cwd} ` : ''}-- ${id}`;
  }
  const command = el('code', 'resume-command', resume);
  const label = el('span', '', 'Copy');
  const copy = el('button', 'copy-command', icon('copy'), label);
  copy.type = 'button';
  copy.setAttribute('aria-label', 'Copy resume command');
  const status = el('span', 'resume-status');
  status.setAttribute('role', 'status');
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(command.textContent);
      label.textContent = 'Copied';
      status.classList.remove('copy-help');
      status.textContent = 'Resume command copied.';
    } catch {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(command);
      selection.removeAllRanges();
      selection.addRange(range);
      status.classList.add('copy-help');
      status.textContent = 'Command selected. Press Cmd-C or Ctrl-C to copy.';
    }
  });
  return el('section', 'resume-panel',
    el('div', 'resume-heading', el('h3', '', 'Resume in Terminal'), copy),
    command,
    el('div', 'resume-session', el('span', '', 'Session ID'), el('code', '', entry.id)),
    status);
}

function promptDisclosure(label, text, open = false) {
  const card = el('details', 'prompt-card',
    el('summary', 'prompt-summary', label, icon('down')),
    el('p', 'prompt-text', text));
  card.open = open;
  return card;
}

async function openDetail(entry, trigger) {
  const request = ++detailRequest;
  detailTrigger = trigger;
  const activityDays = entry.activityDays ?? [entry.day];
  const spansDays = activityDays.length > 1;
  const dateRange = spansDays
    ? `${formatDay(entry.firstDay)} ${clock.format(entry.start)} – ${formatDay(entry.day)} ${clock.format(entry.end)}`
    : `${formatDay(entry.day)} · ${timeRange(entry)}`;
  const heading = el('div', 'detail-intro',
    el('p', 'detail-date', el('span', `row-source harness-${entry.source ?? 'codex'}`, sourceNames[entry.source ?? 'codex']),
      `${dateRange}${entry.archived ? ' · Archived' : ''}`),
    el('h2', '', entry.title),
    el('div', 'detail-location',
      el('p', 'detail-path', icon('folder'), entry.cwd || 'Working directory unavailable'),
      ghosttyAction(entry.cwd)));
  heading.querySelector('h2').id = 'detail-title';
  const stats = el('dl', 'detail-stats',
    el('div', '', el('dt', '', 'Active time'), el('dd', '', duration(entry.activeMs))),
    el('div', '', el('dt', '', 'Tokens'), el('dd', '', number.format(entry.tokens.total))),
    el('div', '', el('dt', '', 'Model'), el('dd', '', entry.model || 'Unavailable')));
  const files = el('section', 'detail-section',
    el('h3', '', 'Changed files', el('span', 'detail-count', number.format(entry.files.length))));
  if (entry.files.length) {
    files.append(el('ul', 'file-list', ...entry.files.map(file =>
      el('li', '', icon('file'), el('code', '', file)))));
  } else {
    files.append(el('p', 'muted', spansDays ? 'No file edits recorded.' : 'No file edits recorded for this day.'));
  }
  const prompts = el('section', 'detail-section', el('h3', '', 'User prompts',
    el('span', 'detail-count', number.format(entry.turns))));
  const instructions = el('div', 'prompt-context');
  const promptBody = el('div', '', el('p', 'muted', 'Loading prompts…'));
  prompts.append(promptBody);
  detailContent.replaceChildren(heading, todoView.drawerSection(entry), resumePanel(entry), stats, instructions, prompts, files);
  detailContent.scrollTop = 0;
  detail.showModal();
  $('#close-detail').focus();
  try {
    const sessionDays = await Promise.all(activityDays.map(async date => {
      const params = new URLSearchParams({ source: entry.source ?? 'codex', day: date, id: entry.id });
      const response = await fetch(`/api/session?${params}`);
      if (!response.ok) throw new Error('Unavailable');
      return response.json();
    }));
    if (request !== detailRequest) return;
    const context = sessionDays.find(session => session.instructions)?.instructions;
    if (context?.system) instructions.append(promptDisclosure('System prompt', context.system));
    if (context?.agents) instructions.append(promptDisclosure('AGENTS.md', context.agents));
    const prompts = sessionDays.flatMap(({ summary, prompts }) => prompts.map(prompt => ({ ...prompt, day: summary.day })))
      .sort((a, b) => a.time - b.time);
    promptBody.replaceChildren(prompts.length
      ? el('ol', 'prompt-list', ...prompts.map(prompt => {
        const displayTime = clock.format(prompt.time);
        const time = el('time', '', spansDays ? `${formatDay(prompt.day)} · ${displayTime}` : displayTime);
        time.dateTime = new Date(prompt.time).toISOString();
        const preview = el('span', 'prompt-preview', prompt.text.slice(0, 180).replace(/\s+/g, ' '));
        return el('li', '', promptDisclosure(el('span', 'prompt-label', time, preview), prompt.text, prompt.text.length <= 600));
      }))
      : el('p', 'muted', spansDays ? 'No user prompts recorded.' : 'No user prompts recorded for this day.'));
  } catch {
    if (request === detailRequest) promptBody.replaceChildren(el('p', 'muted', 'Prompts could not be loaded.'));
  }
}

async function refresh() {
  try {
    const response = await fetch('/api/activity');
    if (!response.ok) throw new Error('Unavailable');
    const text = await response.text();
    if (text === snapshotText) return;
    snapshot = JSON.parse(text);
    snapshotText = text;
    allSessions = snapshot.sessions;
    zone = snapshot.timeZone || 'UTC';
    clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: zone });
    zoneTime = new Intl.DateTimeFormat('en-US', { hourCycle: 'h23', hour: 'numeric', minute: 'numeric', second: 'numeric', timeZone: zone });
    for (const entry of snapshot.sessions) {
      if (!projectColor.has(entry.cwd)) {
        projectColor.set(entry.cwd, projectColors[projectColor.size % projectColors.length]);
      }
    }
    applySourceFilter();
  } catch {
    if (snapshot) return;
    main.setAttribute('aria-busy', 'false');
    main.replaceChildren(el('section', 'empty',
      el('span', 'empty-icon', icon('activity')),
      el('h1', '', 'History is unavailable'),
      el('p', '', 'Check that the local Worklog server is running and can read your session directories.')));
  }
}

function openTodo(id) {
  view = 'todo';
  leaveReport();
  search.value = searches.todo;
  todoView.route('todo/' + id);
  render();
  window.scrollTo(0, 0);
}

const todoView = createTodoView({
  el, icon, button, count, number, compact, duration, formatDay, parentPath, harnessLabel, sourceNames,
  sessionRow, combineSession, openDetail,
  dayLabel: date => (date === snapshot.today ? `Today · ${formatDay(date)}` : dayFormat.format(parseDay(date)))
    + (date.slice(0, 4) !== snapshot.today.slice(0, 4) ? `, ${date.slice(0, 4)}` : ''),
  time: value => clock.format(value),
  zone: () => zone,
  today: () => snapshot?.today ?? '',
  tone: cwd => projectColor.get(cwd),
  sessions: () => snapshot?.sessions ?? [],
  allSessions: () => allSessions,
  query: () => searchQuery('todo'),
  clearQuery: () => {
    searches.todo = '';
    if (view === 'todo') search.value = '';
    todoView.onQuery();
  },
  isActive: () => view === 'todo',
  setHash: fragment => {
    if (view === 'todo') history.replaceState(null, '', location.pathname + location.search + '#' + fragment);
  },
  rerender: () => render(),
  refreshSnapshot: () => refresh(),
  closeDrawer: () => detail.close(),
  navigate: openTodo,
  linksChanged: paintSessionTodos,
});

// Claim a #todo/<id> or #plan address before the first render can pick another todo.
const startRoute = /^#(todo|plan)(\/[\w/-]*)?$/.test(location.hash);
if (startRoute) {
  view = 'todo';
  todoView.route(location.hash.slice(1));
}
await Promise.all([refresh(), loadSavedReports(), todoView.load()]);
if (location.hash.startsWith('#report/') || startRoute) showReportRoute();
else render();
setInterval(async () => {
  const focused = document.activeElement;
  if (document.hidden || detail.open || activeReportDay || document.querySelector('.picker[open]')) return;
  if (snapshot && view === 'date') updateAvailability(day);
  const idle = !main.contains(focused) || focused.matches('h1');
  if (view === 'todo' && idle && !todoView.isEditing() && (await todoView.load()).changed) render();
  if (idle) refresh();
}, 30_000);
