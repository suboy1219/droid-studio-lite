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

export interface WirelessConnectRequest {
  platform: DevicePlatform;
  address: string;
  pairAddress?: string;
  pairCode?: string;
}

export interface DeviceActionResult {
  ok: boolean;
  detail: string;
  devices: DeviceInfo[];
  deviceId?: string;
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

export type InstallPackageKind = 'apk' | 'hap';

export interface InstallPackageRequest {
  deviceId: string;
  url?: string;
  filePath?: string;
  username?: string;
  password?: string;
}

export interface LocalPackageFile {
  path: string;
  name: string;
  bytes: number;
}

export interface InstallProgress {
  phase: 'downloading' | 'installing';
  received?: number;
  total?: number | null;
}

export interface InstallResult {
  ok: true;
  kind: InstallPackageKind;
  fileName: string;
  bytes: number;
  output: string;
}

export type LogcatState = 'idle' | 'running' | 'stopped' | 'disconnected' | 'error';
