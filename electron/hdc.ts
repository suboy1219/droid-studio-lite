import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { readConfig, writeConfig } from './adb';
import { makeDeviceId, parseBundleNames, parseHdcTargets } from './parsers';
import type { DeviceInfo } from './deviceTypes';

const execFileAsync = promisify(execFile);
const HDC_EXE = process.platform === 'win32' ? 'hdc.exe' : 'hdc';

let cachedPath: string | null = null;
const modelCache = new Map<string, { value: string; at: number }>();

function sdkToolchainCandidates(root: string): string[] {
  return [
    path.join(root, 'default', 'openharmony', 'toolchains', HDC_EXE),
    path.join(root, 'openharmony', 'toolchains', HDC_EXE),
    path.join(root, 'sdk', 'default', 'openharmony', 'toolchains', HDC_EXE),
    path.join(root, 'toolchains', HDC_EXE)
  ];
}

function candidateHdcPaths(): string[] {
  const candidates: string[] = [];
  for (const key of ['DEVECO_SDK_HOME', 'HOS_SDK_HOME', 'OHOS_SDK_HOME', 'HARMONYOS_HOME']) {
    const value = process.env[key];
    if (!value) continue;
    if (/hdc(?:\.exe)?$/i.test(value) && existsSync(value)) {
      candidates.unshift(value);
    } else {
      candidates.push(...sdkToolchainCandidates(value));
    }
  }

  const local = process.env.LOCALAPPDATA;
  if (local) {
    for (const root of [
      path.join(local, 'Huawei', 'Sdk'),
      path.join(local, 'Huawei', 'DevEco Studio', 'sdk'),
      path.join(local, 'OpenHarmony', 'Sdk')
    ]) {
      candidates.push(...sdkToolchainCandidates(root));
    }
  }

  for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']]) {
    if (!base) continue;
    candidates.push(
      path.join(base, 'Huawei', 'DevEco Studio', 'sdk', 'default', 'openharmony', 'toolchains', HDC_EXE)
    );
  }

  if (process.env.USERPROFILE) {
    for (const root of [
      path.join(process.env.USERPROFILE, 'CommandLineTools', 'sdk'),
      path.join(process.env.USERPROFILE, 'AppData', 'Local', 'Huawei', 'Sdk')
    ]) {
      candidates.push(...sdkToolchainCandidates(root));
    }
  }

  for (const drive of ['C:', 'D:', 'E:']) {
    candidates.push(
      path.join(drive, 'CommandLineTools', 'sdk', 'default', 'openharmony', 'toolchains', HDC_EXE),
      path.join(drive, 'Huawei', 'DevEco Studio', 'sdk', 'default', 'openharmony', 'toolchains', HDC_EXE),
      path.join(drive, 'DevEco Studio', 'sdk', 'default', 'openharmony', 'toolchains', HDC_EXE)
    );
  }
  return candidates;
}

export function resolveHdc(userDataDir: string): string | null {
  if (cachedPath && existsSync(cachedPath)) return cachedPath;

  const configured = readConfig(userDataDir).hdcPath;
  if (typeof configured === 'string' && configured.trim() && existsSync(configured.trim())) {
    cachedPath = configured.trim();
    return cachedPath;
  }
  if (typeof process.env.HDC_PATH === 'string' && existsSync(process.env.HDC_PATH)) {
    cachedPath = process.env.HDC_PATH;
    return cachedPath;
  }

  for (const candidate of candidateHdcPaths()) {
    if (existsSync(candidate)) {
      cachedPath = candidate;
      return cachedPath;
    }
  }

  for (const entry of (process.env.PATH || '').split(path.delimiter)) {
    if (!entry) continue;
    const candidate = path.join(entry, HDC_EXE);
    if (existsSync(candidate)) {
      cachedPath = candidate;
      return cachedPath;
    }
  }
  return null;
}

export function setHdcPath(userDataDir: string, hdcPath: string) {
  cachedPath = hdcPath;
  writeConfig(userDataDir, { hdcPath });
}

export class HdcUnavailableError extends Error {}

export function hdcBinary(userDataDir: string): string {
  const resolved = resolveHdc(userDataDir);
  if (!resolved) {
    throw new HdcUnavailableError(
      '未找到 hdc。请安装 DevEco Studio / HarmonyOS SDK，或在设置中指定 hdc 路径。'
    );
  }
  return resolved;
}

export async function hdcExec(
  userDataDir: string,
  args: string[],
  serial?: string,
  timeoutMs = 20000
): Promise<{ stdout: string; stderr: string; code: number }> {
  const bin = hdcBinary(userDataDir);
  const fullArgs = serial ? ['-t', serial, ...args] : args;
  try {
    const { stdout, stderr } = await execFileAsync(bin, fullArgs, {
      maxBuffer: 64 * 1024 * 1024,
      windowsHide: true,
      timeout: timeoutMs,
      encoding: 'utf8',
      cwd: path.dirname(bin)
    });
    return { stdout, stderr, code: 0 };
  } catch (error) {
    const err = error as { stdout?: string; stderr?: string; code?: number; message?: string };
    return {
      stdout: err.stdout ?? '',
      stderr: err.stderr ?? err.message ?? '',
      code: typeof err.code === 'number' ? err.code : 1
    };
  }
}

export async function hdcVersion(userDataDir: string): Promise<string | null> {
  if (!resolveHdc(userDataDir)) return null;
  const { stdout, stderr } = await hdcExec(userDataDir, ['-v'], undefined, 8000);
  const text = `${stdout}\n${stderr}`.trim();
  const line = text
    .split(/\r?\n/)
    .map((item) => item.trim())
    .find((item) => /ver|version|\d+\.\d+/i.test(item));
  return line ? line.replace(/^ver:\s*/i, '').trim() || null : null;
}

function cleanModel(text: string): string | null {
  const line = text
    .split(/\r?\n/)
    .map((item) => item.trim())
    .find(Boolean);
  if (!line || /\[fail\]|error|not found|unknown/i.test(line)) return null;
  return line;
}

async function lookupModel(userDataDir: string, serial: string): Promise<string | undefined> {
  const cached = modelCache.get(serial);
  if (cached && (cached.value || Date.now() - cached.at < 60000)) {
    return cached.value || undefined;
  }
  const result = await hdcExec(
    userDataDir,
    ['shell', 'param get const.product.model'],
    serial,
    4000
  );
  const model = cleanModel(`${result.stdout}\n${result.stderr}`) ?? '';
  modelCache.set(serial, { value: model, at: Date.now() });
  return model || undefined;
}

export async function listHdcDevices(userDataDir: string): Promise<DeviceInfo[]> {
  if (!resolveHdc(userDataDir)) return [];

  const result = await hdcExec(userDataDir, ['list', 'targets', '-v'], undefined, 12000);
  let targets = parseHdcTargets(result.stdout);
  const failed = /\[fail\]|unknown|unsupport|error/i.test(`${result.stderr}${result.stdout}`);
  if (!targets.length && failed) {
    const fallback = await hdcExec(userDataDir, ['list', 'targets'], undefined, 12000);
    targets = parseHdcTargets(fallback.stdout);
  }

  const devices: DeviceInfo[] = [];
  for (const target of targets) {
    const model =
      target.state === 'device' ? await lookupModel(userDataDir, target.key) : undefined;
    devices.push({
      id: makeDeviceId('harmony', target.key),
      serial: target.key,
      platform: 'harmony',
      state: target.state,
      model,
      product: 'HarmonyOS',
      transportId: target.transport
    });
  }
  return devices;
}

export async function listHdcApps(userDataDir: string, serial: string): Promise<string[]> {
  const result = await hdcExec(userDataDir, ['shell', 'bm dump -a'], serial, 15000);
  const detail = `${result.stdout}${result.stderr}`.trim();
  if (result.code !== 0 || /\[fail\]/i.test(detail)) {
    throw new Error(detail || '读取应用列表失败');
  }
  return parseBundleNames(result.stdout);
}
