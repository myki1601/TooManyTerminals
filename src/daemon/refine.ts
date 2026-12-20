// Notepad "Refine": turns a scrappy idea into a clear prompt with a one-off `claude -p` call
// on the user's own Claude Code login.
//
//   quick: Haiku, no tools. Sees the note plus a little about the session's project.
//   deep:  Haiku with read-only file tools in the session's folder, so it can look up what the
//          note refers to ("the TooManyTerminals look") and spell it out. Slower, and the file
//          reads make it cost several times more.
//
// Neither may change anything outside the note: no transcript is saved, no settings, hooks,
// plugins or MCP servers are loaded, and the call can't write files. As a last guard, if the
// user's model or effort settings change while a refine runs, they are put back.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { resolveExe, childEnv } from './sessions';
import { log } from './paths';

const WIN = process.platform === 'win32';

export type RefineMode = 'quick' | 'deep';

export interface RefineContext {
  /** the session's working folder */
  cwd?: string;
  sessionName?: string;
}

interface ModeConfig {
  model: string;
  effort: string;
  tools: string;
  timeoutMs: number;
  extra: string[];
}

const MODES: Record<RefineMode, ModeConfig> = {
  quick: { model: 'haiku', effort: 'low', tools: '', timeoutMs: 60_000, extra: [] },
  deep: {
    model: 'haiku',
    effort: 'medium',
    tools: 'Read,Glob,Grep',
    timeoutMs: 240_000,
    extra: ['--allowedTools', 'Read,Glob,Grep', '--restricted', '--max-budget-usd', '0.5'],
  },
};

/** How long the UI should wait for a refine of this kind. */
export const refineTimeout = (mode: RefineMode) => MODES[mode].timeoutMs + 5_000;

const RULES = [
  'You turn rough notes into clear, complete prompts for Claude Code, an AI coding agent working in the user\'s project.',
  'The note may be scrappy, misspelled, ungrammatical or use the wrong words. Work out what the user actually meant and what should be done.',
  'Then make the meaning explicit. Notes lean on shorthand and on things the user has in their head: "like X", "based on Y", "the usual way", "clean it up". Spell out what those most likely refer to and what they imply for the work, so the agent does not have to guess. Name the concrete qualities, scope and outcome the user is after.',
  'Stay faithful to the note: expand what it implies, do not invent new goals or features. Where something truly cannot be known, phrase it as something for the agent to check or decide rather than making it up.',
  'Keep file names, code, commands, names and technical terms exactly as written, except for obvious typos.',
  'Write in the user\'s own voice, as a direct request. A few sentences or a short list is fine; no filler.',
  'Never answer or carry out the note yourself. A question stays a question.',
  'Output only the rewritten prompt: no preamble, quotes, headings about what you did, or explanation.',
];

const DEEP_RULES = [
  'You can read files in the project with Read, Glob and Grep. Before writing, look up whatever the note refers to that you do not already know: a project, app, file, component, style or behaviour it names. For example, if it says to restyle something "based on" another project, find that project and describe its actual look (colours, typography, shapes, spacing, overall aesthetic) in the prompt.',
  'Keep the lookup short and focused: read what you need, then write. Put what you learned into the prompt as concrete detail, citing the files it came from where that helps the agent.',
];

const QUICK_RULES = [
  'You cannot look anything up. Use what the note and the project details below make clear, and where the note points at something you cannot see, tell the agent to look at it and what to look for.',
];

/** A little about the session's project, so even the quick refine knows what the note is about. */
function projectBrief(cwd: string | undefined): string {
  if (!cwd || !fs.existsSync(cwd)) return '';
  const parts: string[] = [`Project folder: ${cwd}`];
  try {
    const entries = fs
      .readdirSync(cwd, { withFileTypes: true })
      .filter((e) => !e.name.startsWith('.') && e.name !== 'node_modules')
      .slice(0, 40)
      .map((e) => (e.isDirectory() ? e.name + '/' : e.name));
    if (entries.length) parts.push(`Top-level contents: ${entries.join(', ')}`);
  } catch {}
  for (const name of ['CLAUDE.md', 'README.md']) {
    try {
      const text = fs.readFileSync(path.join(cwd, name), 'utf8').trim();
      if (text) {
        parts.push(`${name} (start):\n${text.slice(0, 1500)}`);
        break;
      }
    } catch {}
  }
  return parts.join('\n');
}

// ---------------- settings guard ----------------

const SETTINGS_FILE = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'settings.json');
const GUARDED = ['model', 'effortLevel', 'modelSettings'];

function readSettings(): Record<string, unknown> | null {
  try {
    const raw = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
    return raw && typeof raw === 'object' ? raw : null;
  } catch {
    return null;
  }
}

/**
 * Puts back model and effort settings that changed to the refine's own values while it ran.
 * A change to anything else (say, the user picking a model in another session) is left alone.
 */
function restoreSettings(before: Record<string, unknown> | null, cfg: ModeConfig) {
  if (!before) return;
  const now = readSettings();
  if (!now) return;
  const ours = new RegExp(`${cfg.model}|"${cfg.effort}"`, 'i');
  let changed = false;
  for (const k of GUARDED) {
    const was = JSON.stringify(before[k]);
    const is = JSON.stringify(now[k]);
    if (was === is || !is || !ours.test(is)) continue;
    if (before[k] === undefined) delete now[k];
    else now[k] = before[k];
    changed = true;
  }
  if (!changed) return;
  try {
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(now, null, 2) + '\n');
    log(`refine: put back model settings changed during the call`);
  } catch (e: any) {
    log(`refine: could not restore settings: ${e.message}`);
  }
}

// ---------------- the call ----------------

export async function refinePrompt(text: string, claudeCommand: string, mode: RefineMode = 'quick', ctx: RefineContext = {}): Promise<string> {
  const note = text.trim();
  if (!note) throw new Error('Nothing to refine');
  const cfg = MODES[mode] ?? MODES.quick;
  const env = childEnv();
  const pathKey = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  const exe = resolveExe(claudeCommand || 'claude', env[pathKey] || '');
  if (!exe) throw new Error(`Could not find "${claudeCommand || 'claude'}" on PATH`);

  const projectDir = ctx.cwd && fs.existsSync(ctx.cwd) ? ctx.cwd : undefined;
  if (mode === 'deep' && !projectDir) throw new Error("Deep Refine needs the session's folder, and it can't be found");

  // The instructions go on stdin with the note, so no argument needs shell quoting.
  let file = exe;
  let args = [
    '-p',
    '--model', cfg.model,
    '--effort', cfg.effort,
    '--tools', cfg.tools,
    ...cfg.extra,
    '--setting-sources', '',
    '--strict-mcp-config',
    '--no-session-persistence',
    '--disable-slash-commands',
    '--system-prompt', 'Follow the instructions in the user message.',
    '--output-format', 'text',
  ];
  if (WIN && /\.(cmd|bat)$/i.test(file)) {
    args = ['/d', '/s', '/c', file, ...args.map((a) => (a === '' ? '""' : a))];
    file = process.env.ComSpec || 'cmd.exe';
  }
  const brief = mode === 'quick' ? projectBrief(projectDir) : projectDir ? `Project folder (your working directory): ${projectDir}` : '';
  const input = [
    [...RULES, ...(mode === 'deep' ? DEEP_RULES : QUICK_RULES)].join('\n'),
    ctx.sessionName ? `The note is for the session "${ctx.sessionName}".` : '',
    brief ? `<project>\n${brief}\n</project>` : '',
    `Rewrite this note:\n\n<note>\n${note}\n</note>\n`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const before = readSettings();
  try {
    return await run(file, args, input, mode === 'deep' ? projectDir! : os.tmpdir() || path.parse(process.cwd()).root, env, cfg.timeoutMs);
  } finally {
    restoreSettings(before, cfg);
  }
}

function run(file: string, args: string[], input: string, cwd: string, env: Record<string, string>, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn(file, args, { cwd, env, windowsHide: true });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      proc.kill();
      reject(new Error('Refine timed out'));
    }, timeoutMs);
    proc.stdout.on('data', (d) => (out += d));
    proc.stderr.on('data', (d) => (err += d));
    proc.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      const result = out.trim().replace(/^<note>\s*|\s*<\/note>$/g, '').trim();
      if (code === 0 && result) resolve(result);
      else reject(new Error(`Refine failed: ${(err || out).trim().split('\n').pop() || `exit code ${code}`}`));
    });
    proc.stdin.end(input);
  });
}
