import { contextBridge, ipcRenderer } from 'electron';

type Unsubscribe = () => void;

const api = {
  adbStatus: () => ipcRenderer.invoke('adb:status'),
  setAdbPath: (adbPath: string) => ipcRenderer.invoke('adb:setPath', adbPath),
  pickAdbFile: () => ipcRenderer.invoke('adb:pick'),
  hdcStatus: () => ipcRenderer.invoke('hdc:status'),
  setHdcPath: (hdcPath: string) => ipcRenderer.invoke('hdc:setPath', hdcPath),
  pickHdcFile: () => ipcRenderer.invoke('hdc:pick'),

  listDevices: () => ipcRenderer.invoke('devices:list'),
  listDisconnectedDevices: () => ipcRenderer.invoke('devices:disconnected'),
  connectDevice: (request: {
    platform: 'android' | 'harmony';
    address: string;
    pairAddress?: string;
    pairCode?: string;
  }) => ipcRenderer.invoke('devices:connect', request),
  disconnectDevice: (deviceId: string) =>
    ipcRenderer.invoke('devices:disconnect', deviceId),
  resumeDevice: (deviceId: string) => ipcRenderer.invoke('devices:resume', deviceId),
  listApps: (deviceId: string) => ipcRenderer.invoke('apps:list', deviceId),
  pickInstallPackage: (platform: 'android' | 'harmony') =>
    ipcRenderer.invoke('packages:pick', platform),
  installPackage: (request: {
    deviceId: string;
    url?: string;
    filePath?: string;
    username?: string;
    password?: string;
  }) => ipcRenderer.invoke('packages:install', request),
  onInstallProgress: (callback: (progress: unknown) => void): Unsubscribe => {
    const handler = (_event: unknown, progress: unknown) => callback(progress);
    ipcRenderer.on('packages:installProgress', handler);
    return () => ipcRenderer.off('packages:installProgress', handler);
  },
  onDevices: (callback: (devices: unknown[]) => void): Unsubscribe => {
    const handler = (_event: unknown, devices: unknown[]) => callback(devices);
    ipcRenderer.on('devices:changed', handler);
    return () => ipcRenderer.off('devices:changed', handler);
  },

  startLogcat: (options: { deviceId: string; buffers: string[] }) =>
    ipcRenderer.invoke('logcat:start', options),
  stopLogcat: () => ipcRenderer.invoke('logcat:stop'),
  clearLogcat: (deviceId: string) => ipcRenderer.invoke('logcat:clear', deviceId),
  onLogcatBatch: (callback: (batch: unknown[]) => void): Unsubscribe => {
    const handler = (_event: unknown, batch: unknown[]) => callback(batch);
    ipcRenderer.on('logcat:batch', handler);
    return () => ipcRenderer.off('logcat:batch', handler);
  },
  onLogcatStatus: (callback: (state: string, detail?: string) => void): Unsubscribe => {
    const handler = (_event: unknown, state: string, detail?: string) => callback(state, detail);
    ipcRenderer.on('logcat:status', handler);
    return () => ipcRenderer.off('logcat:status', handler);
  },

  fsList: (deviceId: string, dir: string, bundle?: string) =>
    ipcRenderer.invoke('fs:list', deviceId, dir, bundle),
  fsReadText: (deviceId: string, target: string, bundle?: string) =>
    ipcRenderer.invoke('fs:readText', deviceId, target, bundle),
  fsWriteText: (deviceId: string, target: string, content: string, bundle?: string) =>
    ipcRenderer.invoke('fs:writeText', deviceId, target, content, bundle),
  fsDelete: (deviceId: string, paths: string[], bundle?: string) =>
    ipcRenderer.invoke('fs:delete', deviceId, paths, bundle),
  fsMkdir: (deviceId: string, dir: string, bundle?: string) =>
    ipcRenderer.invoke('fs:mkdir', deviceId, dir, bundle),
  fsPull: (deviceId: string, remote: string, bundle?: string, isDir = false) =>
    ipcRenderer.invoke('fs:pull', deviceId, remote, bundle, isDir),
  fsPush: (deviceId: string, remoteDir: string, bundle?: string) =>
    ipcRenderer.invoke('fs:push', deviceId, remoteDir, bundle),

  openLocalText: () => ipcRenderer.invoke('local:open'),
  readLocalText: (filePath: string) => ipcRenderer.invoke('local:read', filePath),
  saveLocalText: (filePath: string, content: string) =>
    ipcRenderer.invoke('local:save', filePath, content),
  saveLocalTextAs: (content: string, suggested: string) =>
    ipcRenderer.invoke('local:saveAs', content, suggested),
  revealInExplorer: (filePath: string) => ipcRenderer.invoke('local:reveal', filePath),

  exportLog: (content: string, suggested: string) =>
    ipcRenderer.invoke('log:export', content, suggested),

  writeClipboard: (text: string) => ipcRenderer.invoke('clipboard:write', text)
};

contextBridge.exposeInMainWorld('api', api);

export type MainApi = typeof api;
