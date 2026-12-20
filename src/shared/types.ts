// Types shared between the daemon, the Electron shell and the UI.

export type SessionStatus =
  | 'starting' // process spawned, Claude not ready yet
  | 'idle' // waiting for a prompt (seen by you)
  | 'working' // Claude is thinking / running tools
  | 'needs-input' // permission prompt, question, plan approval...
  | 'attention' // stopped early (usage limit, error) or interrupted, and you haven't dealt with it
  | 'done' // finished a turn and you haven't looked yet
  | 'exited' // process exited
  | 'dead'; // process gone because the daemon restarted — revivable

export type SessionKind = 'claude' | 'shell';

export type AttentionReason = 'usage-limit' | 'interrupted' | 'error';

export type PermissionMode = '' | 'default' | 'manual' | 'acceptEdits' | 'plan' | 'auto' | 'bypassPermissions' | 'dontAsk';

export interface LaunchOptions {
  model?: string;
  permissionMode?: PermissionMode;
  effort?: string;
  extraArgs?: string;
  /** undefined = no worktree, '' = auto-named worktree, 'name' = named worktree */
  worktree?: string;
  initialPrompt?: string;
  continueLast?: boolean;
  resumeId?: string;
  /** with resumeId: branch the conversation into a new session id (--fork-session) */
  fork?: boolean;
  shell?: string;
  claudeName?: string;
}

export interface SessionInfo {
  id: string;
  name: string;
  kind: SessionKind;
  cwd: string;
  launch: LaunchOptions;
  claudeSessionId?: string;
  hasConversation: boolean;
  status: SessionStatus;
  statusSince: number;
  /** Why it needs input: permission | question | plan | other */
  inputReason?: string;
  lastPrompt?: string;
  lastMessage?: string;
  activity?: string;
  title?: string;
  color?: string;
  pinned?: boolean;
  gitBranch?: string;
  createdAt: number;
  lastActiveAt: number;
  exitCode?: number;
  turns: number;
  workingMs: number;
  toolCount: number;
  pid?: number;
  /** imported from Claude Code's history (not started by TooManyTerminals) */
  imported?: boolean;
  /** session id this one was forked from */
  forkedFrom?: string;
  /** the sidebar group it's filed under; none means the Default group */
  groupId?: string;
  /** context window use, from Claude Code's status line feed */
  context?: ContextUsage;
  /** why it needs attention: usage-limit, interrupted or error */
  attentionReason?: AttentionReason;
  /** the permission mode Claude Code last reported (it changes with Shift+Tab); used when resuming */
  permissionMode?: string;
}

/** How full a Claude session's context window is, as of its latest reply. */
export interface ContextUsage {
  /** tokens in context: input + cache reads + cache writes of the latest request */
  tokens: number;
  /** the model's full context window */
  size: number;
  /** Claude Code's own figure: how close it is to auto-compacting (or to the full window if that's off) */
  pct: number | null;
  /** breakdown of the latest request */
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
  model?: string;
  at: number;
}

/** One Claude plan usage window. resetsAt is epoch ms. */
export interface LimitWindow {
  pct: number;
  resetsAt: number;
}

/** Claude plan quotas, as of the latest status line update from any session. */
export interface UsageLimits {
  fiveHour?: LimitWindow;
  sevenDay?: LimitWindow;
  at: number;
}

/** A user-made sidebar group for organizing sessions. Purely a label: it changes nothing about how they run. */
export interface SessionGroup {
  id: string;
  name: string;
}

/** A conversation found in Claude Code's own history (~/.claude/projects). */
export interface PastSession {
  id: string;
  title: string;
  cwd: string;
  cwdExists: boolean;
  firstPrompt: string;
  lastPrompt: string;
  prompts: number;
  startedAt: number;
  lastActiveAt: number;
  gitBranch?: string;
}

/** A backlog idea in a session's notepad. */
export interface Note {
  id: string;
  /** The Claude session this note belongs to; notes from before per-session notepads have none. */
  sessionId?: string;
  text: string;
  createdAt: number;
  sentAt?: number;
  sentTo?: string;
  /** set once Refine has rewritten it */
  refined?: 'quick' | 'deep';
}

export interface CreateSessionOpts {
  kind: SessionKind;
  cwd?: string;
  name?: string;
  launch?: LaunchOptions;
  cols?: number;
  rows?: number;
}

export type SplitDir = 'row' | 'col';

export interface LeafNode {
  type: 'leaf';
  id: string;
  sessionId: string | null;
}

export interface SplitNode {
  type: 'split';
  id: string;
  dir: SplitDir;
  children: LayoutNode[];
  sizes: number[];
}

export type LayoutNode = LeafNode | SplitNode;

export interface Workspace {
  id: string;
  name: string;
  root: LayoutNode;
  focusedPaneId: string | null;
  zoomedPaneId: string | null;
}

export interface LayoutState {
  workspaces: Workspace[];
  activeId: string;
}

export type DropZone = 'left' | 'right' | 'top' | 'bottom' | 'center';

export type Placement = 'focused' | 'right' | 'down' | 'background';

export interface Preset {
  id: string;
  name: string;
  kind: SessionKind;
  launch: LaunchOptions;
}

export interface Settings {
  claudeCommand: string;
  claudeArgs: string;
  shell: string;
  defaultCwd: string;
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  notifyOnInput: boolean;
  notifyOnDone: boolean;
  sound: boolean;
  autoRevive: boolean;
  closeToTray: boolean;
  gpu: boolean;
  copyOnSelect: boolean;
  /** start sessions with NO_COLOR=1, so Claude Code and most tools print plain text */
  noColor: boolean;
  shiftEnterNewline: boolean;
  snapshotLines: number;
  recentDirs: string[];
  presets: Preset[];
  newSessionPlacement: Placement;
  stallDetection: boolean;
}

export interface DaemonInfo {
  pid: number;
  version: string;
  startedAt: number;
  dataDir: string;
  home: string;
  platform: string;
  windowsBuild: number;
  /** fingerprint of the code this daemon is running; missing on daemons from before it existed */
  build?: string;
}

// ---------- wire protocol ----------

export type ClientMsg =
  | { t: 'attach'; id: string; cols: number; rows: number }
  | { t: 'detach'; id: string }
  | { t: 'in'; id: string; d: string }
  | { t: 'resize'; id: string; cols: number; rows: number }
  | { t: 'layout'; layout: LayoutState }
  | { t: 'req'; rid: number; op: string; args?: any };

export type ServerMsg =
  | { t: 'init'; sessions: SessionInfo[]; layout: LayoutState; settings: Settings; daemon: DaemonInfo; notes: Note[]; groups: SessionGroup[]; limits: UsageLimits | null }
  | { t: 'limits'; limits: UsageLimits | null }
  | { t: 'notes'; notes: Note[] }
  | { t: 'groups'; groups: SessionGroup[] }
  | { t: 'session'; s: SessionInfo }
  | { t: 'removed'; id: string }
  | { t: 'layout'; layout: LayoutState }
  | { t: 'settings'; settings: Settings }
  | { t: 'out'; id: string; d: string }
  | { t: 'snap'; id: string; d: string }
  | { t: 'res'; rid: number; ok: boolean; data?: any; error?: string }
  | { t: 'toast'; level: 'info' | 'error'; msg: string };
