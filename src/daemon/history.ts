// Reads Claude Code's own conversation history (~/.claude/projects/*/<session-id>.jsonl)
// so past sessions can be imported and resumed with `claude --resume <id>`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { PastSession } from '../shared/types';

export function claudeProjectsDir() {
  return path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
}

const clip = (s: string, n: number) => {
  s = s.replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
};

/** The text of a real user prompt, or null for tool results, slash-command wrappers and meta rows. */
function promptText(content: unknown): string | null {
  let t: string | null = null;
  if (typeof content === 'string') t = content;
  else if (Array.isArray(content)) {
    if (content.some((c) => c && c.type === 'tool_result')) return null;
    const tb = content.find((c) => c && c.type === 'text' && typeof c.text === 'string');
    t = tb ? tb.text : null;
  }
  if (!t) return null;
  t = t.trim();
  if (!t || t.startsWith('<') || t.startsWith('Caveat:') || t.startsWith('[Request interrupted')) return null;
  return t;
}

function field<T = string>(line: string, key: string): T | undefined {
  try {
    return JSON.parse(line)[key];
  } catch {
    return undefined;
  }
}

function parseTranscript(text: string, id: string, mtime: number): PastSession | null {
  let customTitle: string | undefined;
  let aiTitle: string | undefined;
  let summary: string | undefined;
  let lastPromptRow: string | undefined;
  let firstPrompt = '';
  let lastPrompt = '';
  let cwd = '';
  let gitBranch: string | undefined;
  let startedAt = 0;
  let prompts = 0;
  for (const line of text.split('\n')) {
    if (!line) continue;
    if (line.includes('"type":"custom-title"')) customTitle = field(line, 'customTitle') || customTitle;
    else if (line.includes('"type":"ai-title"')) aiTitle = field(line, 'aiTitle') || aiTitle;
    else if (line.includes('"type":"summary"')) summary = field(line, 'summary') || summary;
    else if (line.includes('"type":"last-prompt"')) lastPromptRow = field(line, 'lastPrompt') || lastPromptRow;
    else if (line.includes('"type":"user"')) {
      let o: any;
      try {
        o = JSON.parse(line);
      } catch {
        continue;
      }
      if (o.type !== 'user' || o.isMeta || o.isSidechain) continue;
      if (!cwd && typeof o.cwd === 'string') cwd = o.cwd;
      if (!gitBranch && typeof o.gitBranch === 'string' && o.gitBranch !== 'HEAD') gitBranch = o.gitBranch;
      if (!startedAt && o.timestamp) startedAt = Date.parse(o.timestamp) || 0;
      const p = promptText(o.message?.content);
      if (!p) continue;
      prompts++;
      if (!firstPrompt) firstPrompt = p;
      lastPrompt = p;
    }
  }
  if (!prompts || !cwd) return null;
  return {
    id,
    title: clip(customTitle || aiTitle || summary || firstPrompt, 60),
    cwd,
    cwdExists: fs.existsSync(cwd),
    firstPrompt: clip(firstPrompt, 200),
    lastPrompt: clip(lastPromptRow || lastPrompt, 300),
    prompts,
    startedAt: startedAt || mtime,
    lastActiveAt: mtime,
    gitBranch,
  };
}

/** Every resumable conversation in Claude Code's history, newest first. */
export async function scanPastSessions(): Promise<PastSession[]> {
  const root = claudeProjectsDir();
  let dirs: string[];
  try {
    dirs = (await fs.promises.readdir(root, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => path.join(root, d.name));
  } catch {
    return [];
  }
  const out: PastSession[] = [];
  for (const dir of dirs) {
    let files: string[];
    try {
      files = (await fs.promises.readdir(dir)).filter((f) => f.endsWith('.jsonl'));
    } catch {
      continue;
    }
    for (const f of files) {
      const full = path.join(dir, f);
      try {
        const st = await fs.promises.stat(full);
        const info = parseTranscript(await fs.promises.readFile(full, 'utf8'), f.slice(0, -6), st.mtimeMs);
        if (info) out.push(info);
      } catch {}
      // stay responsive to terminal traffic while scanning large histories
      await new Promise((r) => setImmediate(r));
    }
  }
  return out.sort((a, b) => b.lastActiveAt - a.lastActiveAt);
}
