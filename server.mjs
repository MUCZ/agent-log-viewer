import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { sessionHistory } from './agent-sessions.mjs';
import { dailyReports } from './daily-report.mjs';
import { nightlyReports } from './nightly-reports.mjs';
import { dayKey } from './session-log.mjs';
import { runInGhostty } from './terminal.mjs';
import { agentArguments, agents, cleanPath, shellCommand, todoLimits, todoStore, TodoError } from './todos.mjs';

const port = Number(process.env.PORT || 3737);
const loadHistory = sessionHistory();
const todos = todoStore();
const reports = dailyReports({
  ...process.env.WORKLOG_REPORT_DIR ? { directory: process.env.WORKLOG_REPORT_DIR } : {},
  todos: linkedTodos,
});
const nightly = nightlyReports({
  reports,
  sessionsForDay: async day => [...(await getSnapshot()).sessions.values()].filter(s => s.summary.day === day),
  enabled: !/^(0|off|false|no)$/i.test(process.env.WORKLOG_NIGHTLY_REPORTS ?? ''),
  at: process.env.WORKLOG_NIGHTLY_REPORT_TIME,
});
const run = promisify(execFile);
const ghosttyInstalled = Promise.all(['/Applications', join(homedir(), 'Applications')]
  .map(folder => stat(join(folder, 'Ghostty.app')).then(() => true, () => false))).then(found => found.some(Boolean));
const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/project-tree.js', ['project-tree.js', 'text/javascript; charset=utf-8']],
  ['/todo-model.js', ['todo-model.js', 'text/javascript; charset=utf-8']],
  ['/todo-view.js', ['todo-view.js', 'text/javascript; charset=utf-8']],
  ['/todo-map.js', ['todo-map.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/theme.js', ['theme.js', 'text/javascript; charset=utf-8']],
]);

const securityHeaders = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};

let snapshot;
let scannedAt = 0;
let scan;
async function getSnapshot() {
  if (snapshot && Date.now() - scannedAt < 10_000) return snapshot;
  scan ??= loadHistory().then(result => {
    const sessions = [...result.sessions.values()].map(({ summary, prompts }) => ({
      ...summary,
      promptTexts: prompts.map(prompt => prompt.text),
    }));
    sessions.sort((a, b) => b.start - a.start || a.source.localeCompare(b.source) || a.id.localeCompare(b.id));
    const data = JSON.stringify({
      today: dayKey(Date.now()),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      unreadable: result.unreadable,
      sessions,
    });
    scannedAt = Date.now();
    snapshot = { data, sessions: result.sessions, directories: new Set(sessions.map(entry => entry.cwd)) };
    return snapshot;
  }).finally(() => { scan = null; });
  return scan;
}

function respond(response, status, contentType, body) {
  response.writeHead(status, { ...securityHeaders, 'Content-Type': contentType });
  response.end(body);
}

function json(response, status, data) {
  respond(response, status, 'application/json; charset=utf-8', JSON.stringify(data));
}

function sameOrigin(request, origin) {
  const fetchSite = request.headers['sec-fetch-site'];
  return request.headers.origin === origin && (!fetchSite || fetchSite === 'same-origin');
}

// Reads a small same-origin JSON body, or answers the request and returns undefined.
async function readBody(request, response, limit = 8192) {
  const contentType = request.headers['content-type']?.split(';', 1)[0].trim().toLowerCase();
  if (contentType !== 'application/json') {
    json(response, 415, { error: 'Expected a JSON request.' });
    return undefined;
  }
  let body = '';
  request.setEncoding('utf8');
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    body += chunk;
    if (body.length > limit) {
      request.resume();
      json(response, 413, { error: 'This request is too large.' });
      return undefined;
    }
  }
  try {
    return JSON.parse(body);
  } catch {
    json(response, 400, { error: 'Invalid request.' });
    return undefined;
  }
}

async function isFolder(path) {
  return Boolean((await stat(path).catch(() => null))?.isDirectory());
}

async function openInGhostty(request, response, origin) {
  if (!sameOrigin(request, origin)) {
    return json(response, 403, { error: 'Open Ghostty from the local Worklog page.' });
  }
  const body = await readBody(request, response);
  if (body === undefined) return;
  const cwd = body?.cwd;
  if (typeof cwd !== 'string' || !isAbsolute(cwd) || cwd.includes('\0')) {
    return json(response, 400, { error: 'This entry has no absolute working directory.' });
  }
  const { directories } = await getSnapshot();
  if (!directories.has(cwd)) {
    return json(response, 404, { error: 'This folder is not in the local session history.' });
  }
  if (!await isFolder(cwd)) {
    return json(response, 404, { error: 'This folder is no longer available on this Mac.' });
  }
  try {
    await run('/usr/bin/open', ['-b', 'com.mitchellh.ghostty', '--', cwd], { timeout: 8000 });
    return json(response, 200, { opened: true });
  } catch {
    return json(response, 503, { error: 'Ghostty could not open this folder. Check that Ghostty is installed on this Mac.' });
  }
}

// One entry per session, for matching launches to the sessions they started.
function launchCandidates(sessions) {
  const byId = new Map();
  for (const { summary, prompts } of sessions.values()) {
    const key = summary.source + '/' + summary.id;
    const known = byId.get(key);
    if (!known || summary.start < known.start) {
      byId.set(key, { source: summary.source, id: summary.id, cwd: summary.cwd, start: summary.start, firstPrompt: prompts[0]?.text ?? '' });
    }
  }
  return [...byId.values()];
}

// Todos for daily reports. Sessions that pending launches started are linked first, so a report
// sees them even when the todo page has not been opened since.
async function linkedTodos() {
  let list = await todos.list();
  if (list.some(todo => todo.launches.length) && await todos.resolve(launchCandidates((await getSnapshot()).sessions))) {
    list = await todos.list();
  }
  return list;
}

function latestSlice(sessions, ref) {
  let latest;
  for (const { summary } of sessions.values()) {
    if (summary.source === ref?.source && summary.id === ref?.id && (!latest || summary.end > latest.end)) latest = summary;
  }
  return latest;
}

// A project is a folder from the session history or any folder that exists on this Mac.
async function checkProject(project) {
  const path = cleanPath(project);
  if (path && !(await getSnapshot()).directories.has(path) && !await isFolder(path)) {
    throw new TodoError(400, 'This folder does not exist on this Mac.');
  }
  return path;
}

async function todoRoute(request, response, origin, path) {
  const method = request.method;
  if (path === '' && method === 'GET') {
    let list = await todos.list();
    if (list.some(todo => todo.launches.length)) {
      if (await todos.resolve(launchCandidates((await getSnapshot()).sessions))) list = await todos.list();
    }
    return json(response, 200, { todos: list, groups: await todos.groups(), ghostty: await ghosttyInstalled, home: homedir(), limits: todoLimits });
  }
  if (!['POST', 'PATCH', 'DELETE'].includes(method)) return json(response, 405, { error: 'Unsupported method.' });
  if (!sameOrigin(request, origin)) return json(response, 403, { error: 'Edit todos from the local Worklog page.' });
  const body = method === 'DELETE' ? {} : await readBody(request, response, 64 * 1024);
  if (body === undefined) return;

  if (path === '' && method === 'POST') {
    if (body?.restore) {
      const restored = { ...body.restore, project: await checkProject(body.restore.project).catch(() => '') };
      return json(response, 201, { todo: await todos.restore(restored, body.index, body.dependents) });
    }
    return json(response, 201, { todo: await todos.create({ ...body, project: await checkProject(body?.project) }) });
  }
  if (path === '/order' && method === 'POST') return json(response, 200, { order: await todos.reorder(body?.ids) });
  if (path === '/layout' && method === 'POST') return json(response, 200, await todos.layout(body));
  if (path === '/groups' && method === 'POST') return json(response, 201, await todos.createGroup(body));
  const group = path.match(/^\/groups\/([\w-]{1,64})$/);
  if (group && method === 'PATCH') return json(response, 200, { group: await todos.updateGroup(group[1], body) });
  if (group && method === 'DELETE') return json(response, 200, await todos.removeGroup(group[1]));
  if (group || path === '/groups') return json(response, 405, { error: 'Unsupported method.' });

  const match = path.match(/^\/([\w-]{1,64})(?:\/(sessions|launch|blockers|(?:launches|blockers)\/([\w-]{1,64})))?$/);
  if (!match) return json(response, 404, { error: 'Unknown todo request.' });
  const [, id, action, launchId] = match;
  if (action === 'blockers' && method === 'POST') return json(response, 200, { todo: await todos.addBlocker(id, body?.id) });
  if (action?.startsWith('blockers/') && method === 'DELETE') return json(response, 200, { todo: await todos.removeBlocker(id, launchId) });
  if (!action) {
    if (method === 'PATCH') {
      const patch = { ...body };
      if ('project' in patch) patch.project = await checkProject(patch.project);
      return json(response, 200, { todo: await todos.update(id, patch) });
    }
    if (method === 'DELETE') return json(response, 200, await todos.remove(id));
  }
  if (action === 'sessions') {
    const url = new URL(request.url, origin);
    const ref = method === 'DELETE' ? { source: url.searchParams.get('source'), id: url.searchParams.get('id') } : body;
    if (method === 'DELETE') return json(response, 200, { todo: await todos.unlink(id, ref) });
    if (method === 'POST') {
      if (!latestSlice((await getSnapshot()).sessions, ref)) return json(response, 404, { error: 'This session is not in the local history.' });
      return json(response, 200, { todo: await todos.link(id, ref) });
    }
  }
  if (action === 'launch' && method === 'POST') {
    const agent = body?.agent;
    if (!agents.includes(agent)) return json(response, 400, { error: 'Choose Claude Code, Codex or Pi.' });
    const cwd = cleanPath(body.cwd);
    if (!cwd) return json(response, 400, { error: 'Choose a working directory for the session.' });
    if (!await isFolder(cwd)) return json(response, 400, { error: 'This folder does not exist on this Mac.' });
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (!prompt) return json(response, 400, { error: 'Write a first prompt for the session.' });
    if (prompt.length > todoLimits.prompt) return json(response, 400, { error: 'The prompt is too long.' });
    const sessionId = agent === 'codex' ? null : randomUUID();
    const argv = agentArguments({ agent, prompt, sessionId });
    const command = shellCommand(cwd, argv);
    if (body.mode === 'ghostty') {
      try {
        await runInGhostty(cwd, argv);
      } catch {
        return json(response, 503, { error: 'Ghostty could not start the session. Copy the command instead.' });
      }
    }
    const todo = await todos.launch(id, { id: randomUUID(), agent, cwd, prompt, sessionId, command });
    return json(response, 200, { todo, command });
  }
  if (action?.startsWith('launches/') && method === 'DELETE') return json(response, 200, { todo: await todos.dismissLaunch(id, launchId) });
  return json(response, 405, { error: 'Unsupported method.' });
}

const server = createServer(async (request, response) => {
  const host = request.headers.host;
  const origin = `http://${host}`;
  const localHosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  if (!localHosts.includes(host)
      || request.headers.origin && request.headers.origin !== origin
      || request.headers['sec-fetch-site'] === 'cross-site') {
    return json(response, 403, { error: 'Open the viewer from its local address.' });
  }

  try {
    const url = new URL(request.url, origin);
    if (url.pathname === '/api/daily-report') {
      const day = url.searchParams.get('day');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return json(response, 400, { error: 'Invalid report date.' });
      const generate = request.method === 'POST';
      if (generate && request.headers.origin !== origin) return json(response, 403, { error: 'Open Worklog locally to generate reports.' });
      if (!generate && request.method !== 'GET') return json(response, 405, { error: 'Expected GET or POST.' });
      const { sessions } = await getSnapshot();
      const entries = [...sessions.values()].filter(s => s.summary.day === day);
      const state = generate ? await reports.start(day, entries, url.searchParams.get('regenerate') === '1') : await reports.status(day, entries);
      return json(response, state.progress ? 202 : 200, { ...state, nightly: nightly.describe() });
    }
    if (url.pathname === '/api/daily-reports') {
      if (request.method !== 'GET') return json(response, 405, { error: 'Only GET is supported.' });
      return json(response, 200, { days: await reports.list(), nightly: nightly.describe() });
    }
    if (url.pathname === '/api/todos' || url.pathname.startsWith('/api/todos/')) {
      return await todoRoute(request, response, origin, url.pathname.slice('/api/todos'.length));
    }
    if (url.pathname === '/api/open-in-ghostty') {
      if (request.method !== 'POST') return json(response, 405, { error: 'Only POST is supported.' });
      return await openInGhostty(request, response, origin);
    }
    if (request.method !== 'GET') return json(response, 405, { error: 'Only GET is supported.' });
    if (url.pathname === '/api/activity') {
      const { data } = await getSnapshot();
      return respond(response, 200, 'application/json; charset=utf-8', data);
    }
    if (url.pathname === '/api/session') {
      const { sessions } = await getSnapshot();
      const source = url.searchParams.get('source') ?? 'codex';
      const key = `${source}/${url.searchParams.get('day')}/${url.searchParams.get('id')}`;
      const session = sessions.get(key);
      return session ? json(response, 200, { summary: session.summary, prompts: session.prompts, instructions: session.instructions }) : json(response, 404, { error: 'This session is unavailable.' });
    }
    const file = files.get(url.pathname);
    if (!file) return json(response, 404, { error: 'Page not found.' });
    const content = await readFile(new URL(`./public/${file[0]}`, import.meta.url));
    return respond(response, 200, file[1], content);
  } catch (error) {
    if (error instanceof TodoError) return json(response, error.status, { error: error.message });
    console.error('Worklog request failed:', error.code || error.message);
    return json(response, 500, { error: 'Could not read the local session history.' });
  }
});

server.on('error', error => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${port} is in use. Set PORT to use a different one.` : error.message);
  process.exitCode = 1;
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Worklog is available at http://127.0.0.1:${port}`);
  nightly.start();
});
