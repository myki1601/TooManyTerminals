import { contextBridge, ipcRenderer, webUtils } from 'electron';

contextBridge.exposeInMainWorld('tmt', {
  isElectron: true,
  pickDirectory: (defaultPath?: string) => ipcRenderer.invoke('sb:pickDirectory', defaultPath),
  notify: (n: { title: string; body: string; sessionId: string }) => ipcRenderer.send('sb:notify', n),
  setAttention: (a: { attention: number; needsInput: number; done: number; working: number }) => ipcRenderer.send('sb:attention', a),
  openExternal: (url: string) => ipcRenderer.send('sb:openExternal', url),
  getPathForFile: (f: File) => {
    try {
      return webUtils.getPathForFile(f);
    } catch {
      return '';
    }
  },
  restartDaemon: () => ipcRenderer.send('sb:restartDaemon'),
  quitAll: () => ipcRenderer.send('sb:quitAll'),
  setCloseToTray: (v: boolean) => ipcRenderer.send('sb:closeToTray', v),
  getLoginItem: () => ipcRenderer.invoke('sb:getLoginItem'),
  setLoginItem: (v: boolean) => ipcRenderer.send('sb:setLoginItem', v),
  onFocusSession: (cb: (id: string) => void) => ipcRenderer.on('sb:focusSession', (_e, id) => cb(id)),
  onCommand: (cb: (cmd: string) => void) => ipcRenderer.on('sb:command', (_e, cmd) => cb(cmd)),
});
