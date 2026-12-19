# TooManyTerminals

A desktop workspace for running many Claude Code agents at once. Every session lives in a
persistent background daemon (like a tmux server), shows its live status in a sidebar —
**working / needs you / done / idle** — and can be dragged into any split-pane arrangement.

```
┌───────────────────────────── workspace ─────────────────────────────┬──── sidebar ────┐
│ [Main] [Refactor] [+]                                  ⊞ ⊟ ⊡ ⌘ ▮   │ TooManyTerm… [+]│
│ ┌─ api-server ─ $ npm test ───────────┐┌─ web ─ Needs you ─────────┐ │ 1 need you · 2… │
│ │                                     ││ Do you want to proceed?   │ │ ! web           │
│ │  claude …                           ││ ❯ 1. Yes                  │ │ ◐ api-server    │
│ │                                     │└───────────────────────────┘ │ ✓ docs  (done)  │
│ │                                     │┌─ shell ───────────────────┐ │ ○ scratch       │
│ └─────────────────────────────────────┘└───────────────────────────┘ │                 │
└──────────────────────────────────────────────────────────────────────┴─────────────────┘
```

## Running it

```powershell
npm install          # once
npm start            # build + launch the app
npm run app          # launch without rebuilding
npm run shortcut     # optional: Start Menu + Desktop shortcuts
```

Other ways in:

| Command | What it does |
| --- | --- |
| `tmt new [folder]` | start a Claude session from any terminal (`--shell`, `--name`, `--model`, `--mode plan`, `--worktree`, `-p "prompt"`) |
| `tmt ls` | list sessions + status |
| `tmt open` | open the UI in your web browser instead of the app |
| `tmt stop` | stop the daemon and all sessions (they resume on next start) |

Run `npm link` once to get global `tmt` / `toomanyterminals` commands.

## How it works

```
 Electron window ──WebSocket──► daemon (node) ──ConPTY──► claude.exe / shells
 browser tab     ──WebSocket──►   │  headless xterm per session (screen state, scrollback)
 claude hooks    ──HTTP POST───►  │  status engine, state.json, screens/*.ans
```

- **Persistence.** The daemon owns every PTY. Closing the window (or a UI crash) never touches
  a session; reopening reattaches and repaints the exact screen from a headless terminal
  emulator. Window close hides to the tray by default.
- **Survives reboots.** Each Claude session is launched with a known `--session-id`. When the
  daemon starts again it relaunches every session that was running with `claude --resume <id>` in
  its folder (Settings → *Resume running sessions*). Last screens are kept in `~/.toomanyterminals/screens`.
- **Exact status from hooks.** Sessions are started with `--settings ~/.toomanyterminals/claude-hooks.json`,
  which adds lifecycle hooks (SessionStart, UserPromptSubmit, Pre/PostToolUse, PermissionRequest,
  Notification, Stop…) that forward events to the daemon. Your own settings and hooks are untouched.
  The relay prints nothing, so it never adds context to Claude. A screen-scan fallback catches what
  hooks can't report (Esc interrupts, answered prompts, the folder-trust prompt).
- **Needs you** covers permission prompts, `AskUserQuestion`, plan approval (`ExitPlanMode`) and
  MCP elicitation dialogs. **Done** means finished and not yet seen; it turns into **Idle** once
  you look at it.

## Features

**Look** — flat, square, monochrome dark theme in the style of an IDE. Colour only marks status:
blue working, amber needs you, green done, red exited.

**Layout** — drag a session from the sidebar (or a pane's title bar) onto a pane: edges split
left/right/up/down, the middle replaces/swaps. Nest splits any way you like, drag dividers,
double-click a divider to equalize, zoom a pane, multiple named workspaces (drop a session on a
workspace tab to move it; hover while dragging to switch). Layout is saved in the daemon.

**Sidebar** — live status, current activity (`$ npm test`, `Editing api.ts`), last prompt,
permission message, project + git branch, time in state, colour tags, pins, rename, filter,
sort (creation / needs-attention-first / recent / name), group by project or status, status
filter chips, Alt+1…9 hotkeys.

**Notifications** — Windows toast + chime when an agent needs you or finishes (only if you're
not already looking at it); click to jump straight to it. Tray icon and taskbar badge change
colour (amber = needs you, green = done, blue = working); window title shows the count.

**Sessions** — **+** (or Ctrl+Shift+T) asks for a name, a folder (defaults to `~/Workspace`,
changeable in Settings) and Claude or shell, then opens it in an empty pane or the focused one;
arrange it yourself. Restart with resume, restart fresh, stop,
remove, open folder in Explorer / VS Code, copy `claude --resume` command.

**Import past sessions** — the download button in the sidebar header lists every conversation in
Claude Code's history (`~/.claude/projects`) with its title, folder, prompt count and last prompt.
Import all or a selection; they appear as stopped sessions and resume where they left off the
moment you open one. Already-imported conversations are skipped.

**Fork** — the fork button (top bar, pane header, right-click menu, Ctrl+Shift+K) branches a Claude
conversation into a new session (`claude --resume <id> --fork-session`). The fork has the full
history but its own id; the original keeps running untouched.

**Notepad** — the notepad button (Ctrl+Shift+J) opens an idea backlog in a resizable column to the
right of the terminals.
Type an idea and press Enter. Each idea has a **Send** button that types it into the focused Claude
session (or pick another one from its arrow) and presses Enter; sent ideas move to a *Sent* list.
Notes are saved in the daemon.

**Terminal** — WebGL rendering, clickable links, find (Ctrl+Shift+F), Ctrl+C copies when text is
selected, Ctrl+V / right-click paste, Shift+Enter newline for Claude, drag files from Explorer
to paste their paths (images too).

## Keyboard

| | |
| --- | --- |
| Ctrl+Shift+T | New session (name, folder, type) |
| Ctrl+Shift+K | Fork the focused conversation |
| Ctrl+Shift+J | Notepad |
| Ctrl+Shift+H | Import past Claude sessions |
| Ctrl+Shift+Enter | Quick Claude session in the same folder, split right |
| Ctrl+Shift+A | Jump to next session that needs you |
| Ctrl+Shift+P | Command palette (sessions, workspaces, every command) |
| Ctrl+Shift+D / E | Split right / down |
| Ctrl+Shift+W | Close pane (session keeps running) |
| Ctrl+Shift+Z | Zoom pane |
| Ctrl+Shift+Arrows | Move focus between panes |
| Alt+1…9, Alt+↑/↓ | Jump to / cycle sessions |
| Ctrl+PageUp/PageDown, Ctrl+Shift+N | Switch / new workspace |
| Ctrl+Shift+R | Rename session |
| Ctrl+Shift+B | Toggle sidebar |
| Ctrl+= / Ctrl+- / Ctrl+0 | Font size |
| Ctrl+Alt+Space | Show/hide TooManyTerminals from anywhere |
| F1 | Shortcuts & tips · F12 DevTools |

Shortcuts avoid the keys Claude Code itself uses (Esc, Ctrl+C/D/L/R/O/T, Shift+Tab, Alt+V…).

## Files

- `~/.toomanyterminals/state.json` — sessions, layout, settings, notepad
- `~/.toomanyterminals/screens/` — last screen of every session
- `~/.toomanyterminals/daemon.log` — daemon log
- `~/.toomanyterminals/daemon.json` — port + access token of the running daemon (localhost only, token-protected)

## Project layout

```
src/daemon/     PTY + session manager, hook receiver, status engine, HTTP/WS server
src/electron/   desktop shell: daemon supervisor, tray, notifications, badges
src/ui/         React + xterm.js UI (served by the daemon)
src/shared/     protocol types and layout-tree logic shared by both sides
hook/hook.cjs   tiny hook relay Claude Code runs on lifecycle events
bin/            CLI
scripts/dev/    test harnesses (drive the daemon, screenshot the UI)
```
