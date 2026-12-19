// Optional Electron bridge (exposed by the preload script). Undefined in a plain browser.
export interface Bridge {
  isElectron: true;
  pickDirectory(defaultPath?: string): Promise<string | null>;
  notify(n: { title: string; body: string; sessionId: string }): void;
  setAttention(a: { attention: number; needsInput: number; done: number; working: number }): void;
  openExternal(url: string): void;
  getPathForFile(f: File): string;
  restartDaemon(): void;
  quitAll(): void;
  setCloseToTray(v: boolean): void;
  getLoginItem(): Promise<boolean>;
  setLoginItem(v: boolean): void;
  onFocusSession(cb: (id: string) => void): void;
  onCommand(cb: (cmd: string) => void): void;
}

export const bridge: Bridge | undefined = (window as any).tmt;
