// Environment hygiene for the processes TooManyTerminals starts.
//
// When TooManyTerminals is launched from inside a Claude Code tool call (for example by Claude
// restarting the app), it inherits variables that Claude Code sets for its own tool commands.
// Passed on to your sessions they change how they behave: NO_COLOR turns off Claude Code's
// colours, GIT_EDITOR=true skips commit-message editors, CLAUDE_CODE_CHILD_SESSION marks the
// session as a child of another one. These are removed before anything is started.

/** Set by Claude Code for itself or its tool commands; never meaningful to pass on. */
const CLAUDE_INTERNAL = [
  'CLAUDECODE',
  'CLAUDE_PID',
  'CLAUDE_PROJECT_DIR',
  'AI_AGENT',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_SSE_PORT',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_SESSION_ATTENDED',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_CHILD_NOTES_DIR',
  'CLAUDE_CODE_MESSAGING_SOCKET',
  'CLAUDE_CODE_MESSAGING_TOKEN',
  'CLAUDE_CODE_STARTER_READS_FOLDER_SETTINGS',
];

/**
 * Set by Claude Code's tool runner to keep commands non-interactive and plain. A person could
 * set these on purpose, so they're only removed when the environment shows a tool runner
 * launched us.
 */
const TOOL_RUNNER = [
  'CLAUDE_EFFORT',
  'CLAUDE_CODE_EXECPATH',
  'NO_COLOR',
  'GIT_EDITOR',
  'GIT_TERMINAL_PROMPT',
  'GIT_ASKPASS',
  'GCM_INTERACTIVE',
  'COREPACK_ENABLE_AUTO_PIN',
  'PYTHONIOENCODING',
  'PSEXECUTIONPOLICYPREFERENCE',
  'NODEFAULTCURRENTDIRECTORYINEXEPATH',
];

const TMT_OWN = ['TMT_SESSION', 'TMT_PORT', 'TMT_TOKEN', 'TMT_USER_STATUSLINE'];

/** A copy of env without variables that leak in when a Claude Code tool call launched the app. */
export function cleanChildEnv(env: Record<string, string | undefined>, extraStrip: string[] = []): Record<string, string> {
  const upper = (k: string) => k.toUpperCase();
  const keys = Object.keys(env).map(upper);
  const fromToolRunner = keys.includes('CLAUDECODE') || keys.includes('AI_AGENT') || keys.includes('CLAUDE_CODE_CHILD_SESSION');
  const strip = new Set([...CLAUDE_INTERNAL, ...TMT_OWN, ...extraStrip.map(upper), ...(fromToolRunner ? TOOL_RUNNER : [])]);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined || strip.has(upper(k)) || /^ELECTRON_/i.test(k)) continue;
    out[k] = v;
  }
  return out;
}
