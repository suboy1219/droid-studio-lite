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

export function parseAdbPackages(output: string): string[] {
  const packages = new Set<string>();
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    const match = /^package:(\S+)$/.exec(line);
    if (!match) continue;
    const name = match[1];
    if (!/^[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*$/.test(name)) continue;
    packages.add(name);
  }
  return [...packages].sort((a, b) => a.localeCompare(b));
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

export interface DeviceAddress {
  host: string;
  port?: number;
  text: string;
}

function parsePort(raw: string): number {
  if (!/^\d{1,5}$/.test(raw)) {
    throw new Error('端口必须是 1-65535 的数字');
  }
  const port = Number(raw);
  if (port < 1 || port > 65535) {
    throw new Error('端口范围应为 1-65535');
  }
  return port;
}

export function parseDeviceAddress(raw: string): DeviceAddress {
  const input = typeof raw === 'string' ? raw.trim() : '';
  if (!input) throw new Error('请输入设备地址');
  if (input.startsWith('-')) throw new Error('设备地址格式不正确');
  if (/\s/.test(input)) throw new Error('设备地址不能包含空格');

  let host = '';
  let port: number | undefined;
  if (input.startsWith('[')) {
    const closing = input.indexOf(']');
    if (closing <= 1) throw new Error('IPv6 地址格式不正确');
    host = input.slice(1, closing);
    const rest = input.slice(closing + 1);
    if (rest) {
      if (!rest.startsWith(':')) throw new Error('设备地址格式不正确');
      port = parsePort(rest.slice(1));
    }
  } else {
    const first = input.indexOf(':');
    if (first < 0) {
      host = input;
    } else if (first === input.lastIndexOf(':')) {
      host = input.slice(0, first);
      port = parsePort(input.slice(first + 1));
    } else {
      host = input;
    }
  }

  if (!host) throw new Error('主机地址不能为空');
  if (host.includes(':')) {
    if (!/^[0-9A-Fa-f:.%A-Za-z_-]+$/.test(host) || !/^[0-9A-Fa-f]/.test(host)) {
      throw new Error('IPv6 地址格式不正确');
    }
  } else if (!/^[0-9A-Za-z._-]+$/.test(host)) {
    throw new Error('设备地址包含非法字符');
  }

  const text = host.includes(':')
    ? `[${host}]${port ? `:${port}` : ''}`
    : port
      ? `${host}:${port}`
      : host;
  return { host, port, text };
}

export function normalizePairingCode(raw: string): string {
  const code = typeof raw === 'string' ? raw.trim() : '';
  if (!/^\d{6}$/.test(code)) throw new Error('配对码应为 6 位数字');
  return code;
}

export function parseAdbPairResult(
  output: string,
  code = 0
): { ok: boolean; detail: string } {
  const detail = output.trim();
  const failed = /fail|error|incorrect|wrong|denied|cannot|unable|timed out/i.test(detail);
  return {
    ok: code === 0 && !failed && /successfully paired|paired to/i.test(detail),
    detail
  };
}

export function parseWirelessConnectResult(
  platform: DevicePlatform,
  output: string,
  code = 0
): { ok: boolean; detail: string } {
  const detail = output.trim();
  const failed =
    /\[fail\]|fail|error|refused|timed out|unable|cannot|no route|unknown host|not found/i.test(
      detail
    );
  const connected = platform === 'android' ? /connected to/i.test(detail) : true;
  return {
    ok: code === 0 && !failed && connected,
    detail
  };
}
