// Notepad "Refine": turns a scrappy idea into a clear prompt with a one-off, tool-less
// `claude -p` call on the cheapest model. Runs on the user's own Claude Code login.
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { resolveExe, STRIP_ENV } from './sessions';

const WIN = process.platform === 'win32';
const TIMEOUT_MS = 60_000;

const SYSTEM = [
  'You rewrite rough notes into clear prompts for Claude Code, an AI coding agent working in the user\'s project.',
  'The note may be scrappy, misspelled, ungrammatical or use the wrong words. Work out what the user actually meant and what should actually be done, and write that as a clear, direct request in the user\'s own voice.',
  'Keep it about the same length as the note. Do not add requirements, steps or details the note does not imply, and do not pad it.',
  'Keep file names, code, commands, names and technical terms exactly as written, except for obvious typos.',
  'Never answer or carry out the note. A question stays a question.',
  'Output only the rewritten prompt: no preamble, quotes, headings or explanation.',
].join(' ');

export function refinePrompt(text: string, claudeCommand: string): Promise<string> {
  const note = text.trim();
  if (!note) return Promise.reject(new Error('Nothing to refine'));
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !STRIP_ENV.includes(k.toUpperCase())) env[k] = v;
  const pathKey = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  const exe = resolveExe(claudeCommand || 'claude', env[pathKey] || '');
  if (!exe) return Promise.reject(new Error(`Could not find "${claudeCommand || 'claude'}" on PATH`));

  // The system prompt goes on stdin with the note, so no argument needs shell quoting.
  let file = exe;
  let args = [
    '-p',
    '--model', 'haiku',
    '--effort', 'low',
    '--tools', '',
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
  const input = `${SYSTEM}\n\nRewrite this note:\n\n<note>\n${note}\n</note>\n`;

  return new Promise((resolve, reject) => {
    const proc = spawn(file, args, { cwd: os.tmpdir() || path.parse(process.cwd()).root, env, windowsHide: true });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      proc.kill();
      reject(new Error('Refine timed out'));
    }, TIMEOUT_MS);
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
