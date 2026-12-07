import { adbExec } from './adb';
import { hdcExec } from './hdc';
import { modeToOctal, parseDeviceId } from './parsers';
import type { DevicePlatform } from './deviceTypes';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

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

interface CommandResult {
  stdout: string;
  stderr: string;
  code: number;
}

interface DeviceRef {
  platform: DevicePlatform;
  serial: string;
}

function quote(value: string) {
  return `'${value.replace(/'/g, `'"'"'`)}'`;
}

function joinRemote(dir: string, name: string) {
  return dir.endsWith('/') ? `${dir}${name}` : `${dir}/${name}`;
}

function outputOf(result: CommandResult) {
  return `${result.stdout}${result.stderr}`.trim();
}

function isFailureText(text: string) {
  return /\[fail\]|permission denied|operation not permitted|read-only|no such file|not a directory|error:/i.test(
    text
  );
}

function bundleArgs(bundle?: string) {
  return bundle ? ['-b', bundle] : [];
}

function bundleError(bundle: string | undefined, text: string) {
  if (!bundle || !/E003001|Invalid bundle name/i.test(text)) return null;
  return new Error(
    `应用沙箱不可访问：${bundle}\n仅 debug 签名的应用支持 hdc -b，请确认应用已安装且为调试版本。`
  );
}

async function runShell(
  userDataDir: string,
  device: DeviceRef,
  command: string,
  timeoutMs = 20000,
  bundle?: string
): Promise<CommandResult> {
  if (device.platform === 'harmony') {
    return hdcExec(
      userDataDir,
      ['shell', ...bundleArgs(bundle), command],
      device.serial,
      timeoutMs
    );
  }
  if (bundle) throw new Error('应用沙箱仅支持 HarmonyOS 设备');
  return adbExec(userDataDir, ['shell', command], device.serial, timeoutMs);
}

async function sendFile(
  userDataDir: string,
  device: DeviceRef,
  localPath: string,
  remotePath: string,
  timeoutMs: number,
  bundle?: string
): Promise<CommandResult> {
  if (device.platform === 'harmony') {
    return hdcExec(
      userDataDir,
      ['file', 'send', ...bundleArgs(bundle), localPath, remotePath],
      device.serial,
      timeoutMs
    );
  }
  if (bundle) throw new Error('应用沙箱仅支持 HarmonyOS 设备');
  return adbExec(userDataDir, ['push', localPath, remotePath], device.serial, timeoutMs);
}

async function recvFile(
  userDataDir: string,
  device: DeviceRef,
  remotePath: string,
  localPath: string,
  timeoutMs: number,
  bundle?: string
): Promise<CommandResult> {
  if (device.platform === 'harmony') {
    return hdcExec(
      userDataDir,
      ['file', 'recv', ...bundleArgs(bundle), remotePath, localPath],
      device.serial,
      timeoutMs
    );
  }
  if (bundle) throw new Error('应用沙箱仅支持 HarmonyOS 设备');
  return adbExec(userDataDir, ['pull', remotePath, localPath], device.serial, timeoutMs);
}

const LS_LINE =
  /^([-dlbcps][rwxstST-]{9}[+@.]?)\s+(\d+)\s+(\S+)\s+(\S+)\s+([\d,-]+)\s+(\S+)\s+(\S+)\s+([\s\S]*)$/;

function parseLsLine(line: string) {
  const match = LS_LINE.exec(line);
  if (!match) return null;
  const [, mode, , , , size, date, , rawName] = match;
  let name = rawName;
  let target: string | undefined;
  const arrow = rawName.indexOf(' -> ');
  if (arrow > 0) {
    name = rawName.slice(0, arrow);
    target = rawName.slice(arrow + 4);
  }
  return {
    name,
    isDir: mode.startsWith('d'),
    isLink: mode.startsWith('l'),
    size: Number(size) || 0,
    mode,
    date,
    target
  };
}

export async function listDir(
  userDataDir: string,
  deviceId: string,
  remotePath: string,
  bundle?: string
): Promise<RemoteEntry[]> {
  const device = parseDeviceId(deviceId);
  // toybox / HarmonyOS 的 ls 不会展开作为参数传入的符号链接目录，补斜杠强制进入目录。
  const lsPath = remotePath.endsWith('/') ? remotePath : `${remotePath}/`;
  const target = quote(lsPath);
  const result = await runShell(userDataDir, device, `ls -la ${target} 2>&1`, 20000, bundle);
  const combined = outputOf(result);
  const sandboxFailure = bundleError(bundle, combined);
  if (sandboxFailure) throw sandboxFailure;
  const failed =
    result.code !== 0 ||
    /permission denied|operation not permitted|\[fail\]|^ls:/im.test(combined);
  if (failed) {
    const denied = /permission denied|operation not permitted/i.test(combined);
    const hint =
      device.platform === 'harmony' && remotePath.replace(/\/+$/, '') === '/data/local'
        ? '\n提示：HarmonyOS 不允许直接列出 /data/local，请使用 /data/local/tmp。'
        : '';
    throw new Error(
      denied
        ? `权限不足：${remotePath}\n（非 root / 非调试授权的应用无法访问该目录）${hint}`
        : combined || `无法读取 ${remotePath}`
    );
  }

  const entries: RemoteEntry[] = [];
  for (const rawLine of combined.split(/\r?\n/)) {
    const line = rawLine.replace(/\r$/, '');
    if (!line || /^total\s/i.test(line) || line.startsWith('ls:')) continue;
    const parsed = parseLsLine(line);
    if (!parsed || parsed.name === '.' || parsed.name === '..') continue;
    entries.push({
      name: parsed.name,
      path: joinRemote(remotePath, parsed.name),
      isDir: parsed.isDir,
      isLink: parsed.isLink,
      size: parsed.size,
      mode: parsed.mode,
      date: parsed.date,
      target: parsed.target
    });
  }

  entries.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    return a.name.localeCompare(b.name, 'zh-CN');
  });
  return entries;
}

export async function remoteStat(
  userDataDir: string,
  deviceId: string,
  remotePath: string,
  bundle?: string
): Promise<{ size: number; mode: string; isDir: boolean }> {
  const device = parseDeviceId(deviceId);

  if (device.platform === 'harmony') {
    const result = await runShell(
      userDataDir,
      device,
      `ls -ld ${quote(remotePath)} 2>&1`,
      10000,
      bundle
    );
    const text = outputOf(result);
    const sandboxFailure = bundleError(bundle, text);
    if (sandboxFailure) throw sandboxFailure;
    const failed =
      result.code !== 0 ||
      /permission denied|operation not permitted|\[fail\]|^ls:/im.test(text);
    if (failed) {
      throw new Error(text || `无法读取 ${remotePath}`);
    }
    const line = text.split(/\r?\n/).find(Boolean);
    const parsed = line ? parseLsLine(line) : null;
    if (!parsed) throw new Error(`无法解析文件信息：${remotePath}`);
    return {
      size: parsed.size,
      mode: modeToOctal(parsed.mode),
      isDir: parsed.isDir
    };
  }

  if (bundle) throw new Error('应用沙箱仅支持 HarmonyOS 设备');
  const target = quote(remotePath);
  const { stdout } = await adbExec(
    userDataDir,
    ['shell', `stat -c '%s|%a|%F' ${target} 2>/dev/null`],
    device.serial
  );
  const [sizeRaw, modeRaw, typeRaw] = stdout.trim().split('|');
  return {
    size: Number(sizeRaw) || 0,
    mode: (modeRaw || '644').trim(),
    isDir: (typeRaw || '').includes('directory')
  };
}

export async function readRemoteText(
  userDataDir: string,
  deviceId: string,
  remotePath: string,
  bundle?: string,
  maxBytes = 8 * 1024 * 1024
): Promise<string> {
  const device = parseDeviceId(deviceId);
  if (bundle && device.platform !== 'harmony') {
    throw new Error('应用沙箱仅支持 HarmonyOS 设备');
  }

  if (device.platform === 'android') {
    const stat = await remoteStat(userDataDir, deviceId, remotePath);
    if (stat.isDir) throw new Error('目标是目录，无法作为文本打开');
    if (stat.size > maxBytes) {
      throw new Error(`文件过大 (${(stat.size / 1024 / 1024).toFixed(1)} MB)，超过编辑上限`);
    }
    const { stdout, stderr, code } = await adbExec(
      userDataDir,
      ['exec-out', `cat ${quote(remotePath)} 2>/dev/null`],
      device.serial,
      30000
    );
    if (code !== 0) throw new Error(stderr.trim() || '读取失败');
    if (stat.size > 0 && Buffer.byteLength(stdout, 'utf8') < stat.size) {
      throw new Error(`无法完整读取 ${remotePath}（权限不足或文件被占用）`);
    }
    if (stdout.includes('\u0000')) {
      throw new Error('这是二进制文件，编辑器仅支持文本');
    }
    return stdout;
  }

  const stat = await remoteStat(userDataDir, deviceId, remotePath, bundle).catch(() => null);
  if (stat?.isDir) throw new Error('目标是目录，无法作为文本打开');
  if (stat && stat.size > maxBytes) {
    throw new Error(`文件过大 (${(stat.size / 1024 / 1024).toFixed(1)} MB)，超过编辑上限`);
  }

  const scratch = mkdtempSync(path.join(tmpdir(), 'dsl-recv-'));
  try {
    const result = await recvFile(userDataDir, device, remotePath, scratch, 60000, bundle);
    const detail = outputOf(result);
    const sandboxFailure = bundleError(bundle, detail);
    if (sandboxFailure) throw sandboxFailure;
    if (result.code !== 0 || isFailureText(detail)) {
      throw new Error(detail || `读取失败：${remotePath}`);
    }
    let localFile = path.join(scratch, path.basename(remotePath.replace(/\/+$/, '')) || 'file');
    if (!existsSync(localFile)) {
      const files = readdirSync(scratch);
      if (files.length !== 1) {
        throw new Error(`读取失败：${remotePath}（未收到文件）`);
      }
      localFile = path.join(scratch, files[0]);
    }
    const buffer = readFileSync(localFile);
    if (buffer.byteLength > maxBytes) {
      throw new Error(`文件过大 (${(buffer.byteLength / 1024 / 1024).toFixed(1)} MB)，超过编辑上限`);
    }
    if (buffer.includes(0)) {
      throw new Error('这是二进制文件，编辑器仅支持文本');
    }
    return buffer.toString('utf8');
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

export async function writeRemoteText(
  userDataDir: string,
  deviceId: string,
  remotePath: string,
  content: string,
  bundle?: string
): Promise<void> {
  const device = parseDeviceId(deviceId);
  let mode = '644';
  try {
    mode = (await remoteStat(userDataDir, deviceId, remotePath, bundle)).mode;
  } catch {
    /* 新文件保持默认权限 */
  }

  const scratch = mkdtempSync(path.join(tmpdir(), 'dsl-push-'));
  const localFile = path.join(scratch, 'payload.txt');
  writeFileSync(localFile, content, 'utf8');
  try {
    const send = await sendFile(userDataDir, device, localFile, remotePath, 60000, bundle);
    const sandboxFailure = bundleError(bundle, outputOf(send));
    if (sandboxFailure) throw sandboxFailure;
    if (send.code !== 0 || isFailureText(outputOf(send))) {
      throw new Error(outputOf(send) || `写入失败：${remotePath}`);
    }
    // 鸿蒙应用沙箱内的 chmod 被系统拒绝，写入时使用 HDC 的默认权限。
    if (!bundle) {
      const chmodResult = await runShell(
        userDataDir,
        device,
        `chmod ${mode} ${quote(remotePath)} 2>&1`,
        10000
      );
      const chmodDetail = outputOf(chmodResult);
      if (chmodResult.code !== 0 || (chmodDetail && isFailureText(chmodDetail))) {
        if (!/permission denied/i.test(chmodDetail)) {
          throw new Error(chmodDetail || `无法修改权限：${remotePath}`);
        }
      }
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

export async function pullRemote(
  userDataDir: string,
  deviceId: string,
  remotePath: string,
  localDir: string,
  bundle?: string
): Promise<string> {
  const device = parseDeviceId(deviceId);
  const result = await recvFile(
    userDataDir,
    device,
    remotePath,
    localDir,
    10 * 60 * 1000,
    bundle
  );
  const detail = outputOf(result);
  const sandboxFailure = bundleError(bundle, detail);
  if (sandboxFailure) throw sandboxFailure;
  if (result.code !== 0 || isFailureText(detail)) {
    throw new Error(detail || '下载失败');
  }
  return result.stdout.trim();
}

export async function pushLocal(
  userDataDir: string,
  deviceId: string,
  localPaths: string[],
  remoteDir: string,
  bundle?: string
): Promise<string> {
  const device = parseDeviceId(deviceId);
  let last = '';
  for (const localPath of localPaths) {
    const result = await sendFile(
      userDataDir,
      device,
      localPath,
      remoteDir,
      10 * 60 * 1000,
      bundle
    );
    const detail = outputOf(result);
    const sandboxFailure = bundleError(bundle, detail);
    if (sandboxFailure) throw sandboxFailure;
    if (result.code !== 0 || isFailureText(detail)) {
      throw new Error(detail || `上传失败: ${localPath}`);
    }
    last = result.stdout.trim();
  }
  return last;
}

export async function removeRemote(
  userDataDir: string,
  deviceId: string,
  remotePaths: string[],
  bundle?: string
): Promise<void> {
  const device = parseDeviceId(deviceId);
  for (const remotePath of remotePaths) {
    const result = await runShell(
      userDataDir,
      device,
      `rm -rf ${quote(remotePath)} 2>&1`,
      20000,
      bundle
    );
    const detail = outputOf(result);
    const sandboxFailure = bundleError(bundle, detail);
    if (sandboxFailure) throw sandboxFailure;
    if (detail && isFailureText(detail)) {
      throw new Error(detail);
    }
  }
}

export async function makeDir(
  userDataDir: string,
  deviceId: string,
  remotePath: string,
  bundle?: string
): Promise<void> {
  const device = parseDeviceId(deviceId);
  const result = await runShell(
    userDataDir,
    device,
    `mkdir -p ${quote(remotePath)} 2>&1`,
    20000,
    bundle
  );
  const detail = outputOf(result);
  const sandboxFailure = bundleError(bundle, detail);
  if (sandboxFailure) throw sandboxFailure;
  if (detail && isFailureText(detail)) throw new Error(detail);
}
