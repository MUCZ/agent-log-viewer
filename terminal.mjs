import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir, userInfo } from 'node:os';
import { basename, join } from 'node:path';
import { promisify } from 'node:util';
import { shellQuote } from './todos.mjs';

const run = promisify(execFile);

export function loginShell() {
  let shell = process.env.SHELL;
  try { shell = userInfo().shell || shell; } catch {}
  return ['zsh', 'bash'].includes(basename(shell ?? '')) ? shell : '/bin/zsh';
}

// The script runs the agent through an interactive login shell so it finds the same PATH as a new
// terminal tab, then leaves that shell open after the agent exits. It deletes itself first.
export function launcherScript(cwd, argv, shell = loginShell()) {
  const inner = `${argv.map(shellQuote).join(' ')}; exec ${shellQuote(shell)} -l`;
  return [
    '#!/bin/sh',
    'rm -f -- "$0"; rmdir -- "${0%/*}" 2>/dev/null',
    `cd -- ${shellQuote(cwd)} || exit 1`,
    `exec ${shellQuote(shell)} -lic ${shellQuote(inner)}`,
    '',
  ].join('\n');
}

export async function runInGhostty(cwd, argv) {
  const directory = await mkdtemp(join(tmpdir(), 'worklog-'));
  const script = join(directory, 'launch.sh');
  await writeFile(script, launcherScript(cwd, argv), { mode: 0o700 });
  try {
    await run('/usr/bin/open', ['-n', '-b', 'com.mitchellh.ghostty', '--args',
      '--quit-after-last-window-closed=true', '-e', '/bin/sh', script], { timeout: 8000 });
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}
