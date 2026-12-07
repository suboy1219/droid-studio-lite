import type {
  AdbStatus,
  DeviceInfo,
  EditorTab,
  HdcStatus,
  LogEntry,
  RemoteEntry
} from './types';

declare global {
  interface Window {
    api: {
      adbStatus(): Promise<AdbStatus>;
      setAdbPath(adbPath: string): Promise<AdbStatus>;
      pickAdbFile(): Promise<AdbStatus | null>;
      hdcStatus(): Promise<HdcStatus>;
      setHdcPath(hdcPath: string): Promise<HdcStatus>;
      pickHdcFile(): Promise<HdcStatus | null>;
      listDevices(): Promise<DeviceInfo[]>;
      listApps(deviceId: string): Promise<string[]>;
      onDevices(callback: (devices: DeviceInfo[]) => void): () => void;
      startLogcat(options: { deviceId: string; buffers: string[] }): Promise<{ ok: boolean }>;
      stopLogcat(): Promise<{ ok: boolean }>;
      clearLogcat(deviceId: string): Promise<{ ok: boolean; detail?: string }>;
      onLogcatBatch(callback: (batch: LogEntry[]) => void): () => void;
      onLogcatStatus(callback: (state: string, detail?: string) => void): () => void;
      fsList(deviceId: string, dir: string, bundle?: string): Promise<RemoteEntry[]>;
      fsReadText(deviceId: string, target: string, bundle?: string): Promise<string>;
      fsWriteText(deviceId: string, target: string, content: string, bundle?: string): Promise<{ ok: boolean }>;
      fsDelete(deviceId: string, paths: string[], bundle?: string): Promise<{ ok: boolean }>;
      fsMkdir(deviceId: string, dir: string, bundle?: string): Promise<{ ok: boolean }>;
      fsPull(deviceId: string, remote: string, bundle?: string): Promise<{ ok: boolean; canceled?: boolean; output?: string }>;
      fsPush(deviceId: string, remoteDir: string, bundle?: string): Promise<{ ok: boolean; canceled?: boolean; output?: string }>;
      openLocalText(): Promise<{ ok: boolean; canceled?: boolean; files?: EditorTab[] }>;
      readLocalText(filePath: string): Promise<string>;
      saveLocalText(filePath: string, content: string): Promise<{ ok: boolean }>;
      saveLocalTextAs(content: string, suggested: string): Promise<{ ok: boolean; canceled?: boolean; path?: string }>;
      revealInExplorer(filePath: string): Promise<{ ok: boolean }>;
      exportLog(content: string, suggested: string): Promise<{ ok: boolean; canceled?: boolean; path?: string }>;
      writeClipboard(text: string): Promise<{ ok: boolean }>;
    };
  }
}

export {};
