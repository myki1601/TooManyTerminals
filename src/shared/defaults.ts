import type { Settings } from './types';

export function defaultSettings(): Settings {
  return {
    claudeCommand: 'claude',
    claudeArgs: '',
    shell: 'powershell.exe',
    defaultCwd: '',
    fontFamily: '"Cascadia Code", "Cascadia Mono", Consolas, "Courier New", monospace',
    fontSize: 13,
    lineHeight: 1.15,
    notifyOnInput: true,
    notifyOnDone: true,
    sound: true,
    autoRevive: true,
    closeToTray: true,
    gpu: true,
    copyOnSelect: false,
    noColor: false,
    shiftEnterNewline: true,
    snapshotLines: 3000,
    recentDirs: [],
    newSessionPlacement: 'focused',
    stallDetection: true,
    presets: [
      { id: 'claude', name: 'Claude', kind: 'claude', launch: {} },
      { id: 'claude-plan', name: 'Claude · plan mode', kind: 'claude', launch: { permissionMode: 'plan' } },
      { id: 'claude-accept', name: 'Claude · accept edits', kind: 'claude', launch: { permissionMode: 'acceptEdits' } },
      { id: 'claude-continue', name: 'Claude · continue last', kind: 'claude', launch: { continueLast: true } },
      { id: 'shell', name: 'Shell', kind: 'shell', launch: {} },
    ],
  };
}
