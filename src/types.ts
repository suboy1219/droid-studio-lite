export type DevicePlatform = 'android' | 'harmony';

export interface DeviceInfo {
  id: string;
  serial: string;
  platform: DevicePlatform;
  state: string;
  model?: string;
  product?: string;
  transportId?: string;
}

export interface LogEntry {
  id: number;
  date: string;
  time: string;
  pid: number;
  tid: number;
  level: string;
  tag: string;
  message: string;
}

export interface RemoteEntry {
  name: string;
  path: string;
  isDir: boolean;
  isLink: boolean;
  size: number;
  mode: string;
  date: string;
  target?: string;
}

export interface EditorTab {
  id: string;
  kind: 'local' | 'remote' | 'snapshot';
  path: string;
  name: string;
  content: string;
  dirty: boolean;
  deviceId?: string;
  bundle?: string;
}

export interface AdbStatus {
  adbPath: string | null;
  version: string | null;
  ok: boolean;
}

export interface HdcStatus {
  hdcPath: string | null;
  version: string | null;
  ok: boolean;
}

export type LogcatState = 'idle' | 'running' | 'stopped' | 'disconnected' | 'error';
