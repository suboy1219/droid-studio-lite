import type { DevicePlatform } from './deviceTypes';

export interface RawLogEntry {
  date: string;
  time: string;
  pid: number;
  tid: number;
  level: string;
  tag: string;
  message: string;
}

export interface HdcTarget {
  key: string;
  state: string;
  transport?: string;
}

const HDC_STATUSES = new Set([
  'connected',
  'ready',
  'offline',
  'unauthorized',
  'unknown'
]);

const HDC_TRANSPORTS = new Set(['usb', 'tcp', 'wifi', 'uart']);

export function makeDeviceId(platform: DevicePlatform, serial: string): string {
  return `${platform === 'harmony' ? 'hdc' : 'adb'}:${serial}`;
}

export function parseDeviceId(deviceId: string): {
  platform: DevicePlatform;
  serial: string;
} {
  const separator = deviceId.indexOf(':');
  if (separator <= 0) {
    throw new Error(`无效的设备标识：${deviceId}`);
  }
  const prefix = deviceId.slice(0, separator);
  const serial = deviceId.slice(separator + 1);
  if (!serial) throw new Error(`无效的设备标识：${deviceId}`);
  if (prefix === 'adb') return { platform: 'android', serial };
  if (prefix === 'hdc') return { platform: 'harmony', serial };
  throw new Error(`未知的设备类型：${prefix}`);
}

export function normalizeHdcState(raw: string): string {
  switch (raw.toLowerCase()) {
    case 'connected':
    case 'ready':
      return 'device';
    case 'offline':
      return 'offline';
    case 'unauthorized':
      return 'unauthorized';
    case 'unknown':
      return 'unknown';
    default:
      return raw.toLowerCase();
  }
}

function looksLikeHdcKey(value: string): boolean {
  if (!value || value.startsWith('[') || value.startsWith('-')) return false;
  if (/^(connect|server|client|openharmony|usage|error|fail|empty|ver:?)/i.test(value)) {
    return false;
  }
  return true;
}

/**
 * 同时兼容 hdc list targets 与 hdc list targets -v 的输出。
 * -v 的列：connect-key, 连接方式, 状态, 主机, hdc 标识。
 */
export function parseHdcTargets(output: string): HdcTarget[] {
  const targets: HdcTarget[] = [];
  const seen = new Set<string>();
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('[')) continue;
    const parts = line.split(/\s+/);
    if (parts.length >= 5 && HDC_TRANSPORTS.has(parts[1].toLowerCase())) {
      const key = parts[0];
      if (!looksLikeHdcKey(key) || seen.has(key)) continue;
      seen.add(key);
      targets.push({
        key,
        state: normalizeHdcState(parts[2]),
        transport: parts[1].toUpperCase()
      });
      continue;
    }
    if (parts.length === 2 && HDC_STATUSES.has(parts[1].toLowerCase())) {
      const key = parts[0];
      if (!looksLikeHdcKey(key) || seen.has(key)) continue;
      seen.add(key);
      targets.push({ key, state: normalizeHdcState(parts[1]) });
      continue;
    }
    if (parts.length === 1 && looksLikeHdcKey(parts[0])) {
      const key = parts[0];
      if (seen.has(key)) continue;
      seen.add(key);
      targets.push({ key, state: 'device' });
    }
  }
  return targets;
}

export function parseBundleNames(output: string): string[] {
  const bundles = new Set<string>();
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || /^ID:\s*\d+:?$/i.test(line)) continue;
    if (!/^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+$/.test(line)) continue;
    bundles.add(line);
  }
  return [...bundles].sort((a, b) => a.localeCompare(b));
}

const HILOG_HEADER =
  /^(\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2}\.\d{3})\s+(\d+)\s+(\d+)\s+([VDIWEFA])\s+(.*)$/;

export function parseHilogLine(line: string): RawLogEntry | null {
  const match = HILOG_HEADER.exec(line);
  if (!match) return null;
  const [, date, time, pid, tid, level, rest] = match;

  // tag 中可能存在 "::"（如 OHOS::RS），因此优先按 ": " 分隔。
  let tag = rest;
  let message = '';
  const separator = rest.indexOf(': ');
  if (separator > 0) {
    tag = rest.slice(0, separator);
    message = rest.slice(separator + 2);
  } else {
    const lastColon = rest.lastIndexOf(':');
    if (lastColon > 0) {
      tag = rest.slice(0, lastColon);
      message = rest.slice(lastColon + 1).trimStart();
    }
  }

  return {
    date,
    time,
    pid: Number(pid),
    tid: Number(tid),
    level,
    tag: tag.trim(),
    message
  };
}

export function modeToOctal(mode: string): string {
  if (!/^[-dlbcps][rwxstST-]{9}/.test(mode)) return '644';
  let result = '';
  for (let index = 1; index <= 9; index += 3) {
    let value = 0;
    if (mode[index] === 'r') value |= 4;
    if (mode[index + 1] === 'w') value |= 2;
    if (['x', 's', 't'].includes(mode[index + 2])) value |= 1;
    result += value;
  }
  return result;
}
