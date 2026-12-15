import { createWriteStream } from 'node:fs';
import { mkdir, open, rm, stat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';

export type InstallPackageKind = 'apk' | 'hap';
export type InstallPhase = 'downloading' | 'installing';

export interface InstallProgress {
  phase: InstallPhase;
  received?: number;
  total?: number | null;
}

export interface PackageInstallResult {
  ok: true;
  kind: InstallPackageKind;
  fileName: string;
  bytes: number;
  output: string;
}

export interface PackageInstallOptions {
  platform: 'android' | 'harmony';
  url: string;
  username?: string;
  password?: string;
  tempDir: string;
  runCommand: CommandRunner;
  onProgress?: (progress: InstallProgress) => void;
  fetchImpl?: typeof fetch;
  maxBytes?: number;
  installTimeoutMs?: number;
}

export interface LocalPackageInstallOptions {
  platform: 'android' | 'harmony';
  filePath: string;
  runCommand: CommandRunner;
  onProgress?: (progress: InstallProgress) => void;
  maxBytes?: number;
  installTimeoutMs?: number;
}

interface CommandResult {
  stdout: string;
  stderr: string;
  code: number;
}

type CommandRunner = (args: string[], timeoutMs: number) => Promise<CommandResult>;

const DEFAULT_MAX_BYTES = 4 * 1024 * 1024 * 1024;
const DEFAULT_INSTALL_TIMEOUT = 10 * 60 * 1000;
const DOWNLOAD_TIMEOUT = 30 * 60 * 1000;

export function packageKindForPlatform(
  platform: 'android' | 'harmony'
): InstallPackageKind {
  return platform === 'harmony' ? 'hap' : 'apk';
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function resolveDownloadUrl(
  rawUrl: string,
  username = '',
  password = ''
): { url: string; authorization?: string } {
  const raw = rawUrl.trim();
  if (!raw) throw new Error('请输入安装包下载地址');

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('下载地址格式不正确');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    if (parsed.protocol === 'file:' || /^[a-zA-Z]:[\\/]/.test(raw)) {
      throw new Error('不支持本地文件路径，请填写 http/https 下载地址');
    }
    throw new Error(
      `仅支持 http/https 下载地址（当前协议：${parsed.protocol.replace(/:$/, '')}）`
    );
  }

  const hasExplicitCredentials = Boolean(username.trim() || password);
  const urlUsername = safeDecode(parsed.username);
  const urlPassword = safeDecode(parsed.password);
  const user = hasExplicitCredentials ? username.trim() : urlUsername;
  const pass = hasExplicitCredentials ? password : urlPassword;

  parsed.username = '';
  parsed.password = '';

  if (pass && !user) throw new Error('填写密码时必须同时填写用户名');

  return {
    url: parsed.toString(),
    authorization: user
      ? `Basic ${Buffer.from(`${user}:${pass}`, 'utf8').toString('base64')}`
      : undefined
  };
}

export function filenameFromDisposition(header?: string | null): string {
  if (!header) return '';

  const encoded = /filename\*\s*=\s*(?:UTF-8'')?("?)([^";]+)\1/i.exec(header);
  if (encoded?.[2]) return safeDecode(encoded[2].trim());

  const plain = /filename\s*=\s*("([^"]+)"|([^;]+))/i.exec(header);
  const value = (plain?.[2] ?? plain?.[3] ?? '').trim();
  return safeDecode(value);
}

export function packageKindFromName(value?: string | null): InstallPackageKind | null {
  if (!value) return null;
  const name = safeDecode(value).split(/[?#]/)[0] ?? '';
  if (/\.hap\s*$/i.test(name)) return 'hap';
  if (/\.apk\s*$/i.test(name)) return 'apk';
  return null;
}

export function inferPackageKind(
  url: URL,
  contentDisposition?: string | null,
  contentType?: string | null
): InstallPackageKind | null {
  const candidates: string[] = [url.pathname, filenameFromDisposition(contentDisposition)];
  for (const key of ['filename', 'file', 'name', 'download']) {
    const value = url.searchParams.get(key);
    if (value) candidates.push(value);
  }
  for (const candidate of candidates) {
    const kind = packageKindFromName(candidate);
    if (kind) return kind;
  }

  const type = (contentType ?? '').toLowerCase();
  if (type.includes('android.package-archive')) return 'apk';
  if (/(?:^|[./+-])hap(?:$|[.;+-])/i.test(type)) return 'hap';
  return null;
}

export function displayPackageName(
  url: URL,
  contentDisposition: string | null | undefined,
  kind: InstallPackageKind
): string {
  let name = filenameFromDisposition(contentDisposition) || path.basename(url.pathname);
  name = safeDecode(name)
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .trim();
  if (!name || name === '.' || name === '..') name = `package.${kind}`;
  if (!new RegExp(`\\.${kind}$`, 'i').test(name)) name = `${name}.${kind}`;
  return name.length > 160 ? name.slice(name.length - 160) : name;
}

function httpErrorMessage(status: number): string {
  if (status === 401 || status === 403) {
    return `下载失败：HTTP ${status}，请检查用户名和密码；Jenkins 可尝试使用 API Token 作为密码。`;
  }
  if (status === 404) return '下载失败：HTTP 404，安装包地址不存在。';
  if (status >= 500) return `下载失败：服务器返回 HTTP ${status}。`;
  return `下载失败：服务器返回 HTTP ${status}。`;
}

async function discardResponse(response: Response) {
  try {
    await response.body?.cancel();
  } catch {}
}

function cleanCommandOutput(text: string): string {
  return text
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\r/g, '')
    .trim();
}

export function parseInstallOutput(
  platform: 'android' | 'harmony',
  code: number,
  stdout: string,
  stderr: string
): { ok: boolean; output: string; message?: string } {
  const output = cleanCommandOutput(`${stdout}\n${stderr}`);
  const failed = /\[fail\]|\bfailure\b|\bfailed\b|\berror\b|exception|not found|invalid|denied/i.test(
    output
  );
  const succeeded =
    platform === 'android' ? /\bSuccess\b/i.test(output) : !failed && code === 0;

  if (code === 0 && !failed && (platform === 'harmony' || succeeded)) {
    return { ok: true, output };
  }

  if (/INSTALL_FAILED_VERSION_DOWNGRADE|9568263|version downgrade/i.test(output)) {
    return {
      ok: false,
      output,
      message: '安装失败：设备上已安装更高版本，当前安装包被拒绝降级。请安装更高版本，或先手动卸载旧应用。'
    };
  }
  if (
    /INSTALL_FAILED_UPDATE_INCOMPATIBLE|signatures? do(?:es)? not match|signature mismatch/i.test(
      output
    )
  ) {
    return {
      ok: false,
      output,
      message: '安装失败：新包与设备上已安装应用的签名不一致，需要先卸载旧应用。'
    };
  }
  if (/INSTALL_FAILED_INSUFFICIENT_STORAGE|insufficient storage|no space left/i.test(output)) {
    return { ok: false, output, message: '安装失败：设备存储空间不足。' };
  }
  if (/E000004|communication channel is being established/i.test(output)) {
    return {
      ok: false,
      output,
      message: '安装失败：设备通信通道尚未就绪。请解锁设备、保持亮屏，并重新插拔 USB 后重试。'
    };
  }
  if (/device offline|unauthorized|not found or connected/i.test(output)) {
    return {
      ok: false,
      output,
      message: '安装失败：设备已离线或未授权，请重新连接并确认 USB 调试授权。'
    };
  }

  const detail = output.length > 1000 ? `${output.slice(0, 1000)}…` : output;
  return {
    ok: false,
    output,
    message: detail ? `安装失败：${detail}` : `安装失败：命令退出码 ${code}`
  };
}

async function assertZipPackage(
  filePath: string,
  source: 'download' | 'local' = 'download'
) {
  const handle = await open(filePath, 'r');
  try {
    const header = Buffer.alloc(4);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    const zip =
      bytesRead === 4 &&
      header[0] === 0x50 &&
      header[1] === 0x4b &&
      ((header[2] === 0x03 && header[3] === 0x04) ||
        (header[2] === 0x05 && header[3] === 0x06) ||
        (header[2] === 0x07 && header[3] === 0x08));
    if (!zip) {
      throw new Error(
        source === 'local'
          ? '所选文件不是有效的 APK/HAP 安装包，请确认选择的是完整的安装包文件。'
          : '下载内容不是有效的 APK/HAP 安装包。请确认 URL 返回的是安装包，而不是登录页或错误信息。'
      );
    }
  } finally {
    await handle.close();
  }
}

function localPackageKind(filePath: string): InstallPackageKind | null {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.apk') return 'apk';
  if (ext === '.hap') return 'hap';
  return null;
}

async function runPackageInstall(options: {
  platform: 'android' | 'harmony';
  kind: InstallPackageKind;
  filePath: string;
  fileName: string;
  bytes: number;
  runCommand: CommandRunner;
  onProgress?: (progress: InstallProgress) => void;
  installTimeoutMs?: number;
}): Promise<PackageInstallResult> {
  options.onProgress?.({ phase: 'installing' });
  const command = await options.runCommand(
    ['install', '-r', options.filePath],
    options.installTimeoutMs ?? DEFAULT_INSTALL_TIMEOUT
  );
  const result = parseInstallOutput(
    options.platform,
    command.code,
    command.stdout,
    command.stderr
  );
  if (!result.ok) throw new Error(result.message ?? '安装失败');

  return {
    ok: true,
    kind: options.kind,
    fileName: options.fileName,
    bytes: options.bytes,
    output: result.output
  };
}

export async function installLocalPackage(
  options: LocalPackageInstallOptions
): Promise<PackageInstallResult> {
  const rawPath = typeof options.filePath === 'string' ? options.filePath.trim() : '';
  if (!rawPath) throw new Error('请选择本地安装包');
  if (!path.isAbsolute(rawPath)) {
    throw new Error('安装包路径必须是绝对路径，请重新选择文件。');
  }

  const kind = packageKindForPlatform(options.platform);
  const actualKind = localPackageKind(rawPath);
  if (!actualKind) {
    throw new Error(`请选择 .${kind} 安装包（仅支持 .apk / .hap 文件）。`);
  }
  if (actualKind !== kind) {
    throw new Error(
      `当前设备需要 .${kind} 安装包，但选择的文件是 .${actualKind}。请切换到对应设备或更换文件。`
    );
  }

  const filePath = path.resolve(rawPath);
  let fileStat;
  try {
    fileStat = await stat(filePath);
  } catch {
    throw new Error('找不到所选的安装包文件，请确认文件仍在原位置后重新选择。');
  }
  if (!fileStat.isFile()) throw new Error('所选路径不是安装包文件，请重新选择。');
  if (!fileStat.size) throw new Error('安装包为空，无法安装。');

  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  if (fileStat.size > maxBytes) throw new Error('安装包超过 4 GB，无法安装。');
  await assertZipPackage(filePath, 'local');

  return runPackageInstall({
    platform: options.platform,
    kind,
    filePath,
    fileName: path.basename(filePath),
    bytes: fileStat.size,
    runCommand: options.runCommand,
    onProgress: options.onProgress,
    installTimeoutMs: options.installTimeoutMs
  });
}

export async function installPackage(
  options: PackageInstallOptions
): Promise<PackageInstallResult> {
  const kind = packageKindForPlatform(options.platform);
  const { url, authorization } = resolveDownloadUrl(
    options.url,
    options.username,
    options.password
  );
  const fetchImpl = options.fetchImpl ?? fetch;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;

  let response: Response;
  try {
    response = await fetchImpl(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT),
      headers: {
        Accept: 'application/octet-stream, application/vnd.android.package-archive, */*',
        'User-Agent': 'DroidStudioLite/0.1.8',
        ...(authorization ? { Authorization: authorization } : {})
      }
    });
  } catch {
    throw new Error('下载失败：无法连接下载地址，请检查网络、URL 或代理设置。');
  }

  if (!response.ok) {
    await discardResponse(response);
    throw new Error(httpErrorMessage(response.status));
  }

  const contentType = response.headers.get('content-type') ?? '';
  if (/text\/html|application\/xhtml\+xml/i.test(contentType)) {
    await discardResponse(response);
    throw new Error(
      '下载地址返回的是网页而不是安装包，通常表示需要登录或账号密码无效。'
    );
  }

  const finalUrl = new URL(response.url || url);
  const contentDisposition = response.headers.get('content-disposition');
  const inferred = inferPackageKind(finalUrl, contentDisposition, contentType);
  if (inferred && inferred !== kind) {
    await discardResponse(response);
    throw new Error(
      `当前设备需要 .${kind} 安装包，但下载地址指向 .${inferred}。请切换到对应设备或更换 URL。`
    );
  }

  const contentLength = Number(response.headers.get('content-length') ?? '');
  const encoding = (response.headers.get('content-encoding') ?? '').toLowerCase();
  const total =
    encoding && encoding !== 'identity'
      ? null
      : Number.isFinite(contentLength) && contentLength > 0
        ? contentLength
        : null;
  if (total && total > maxBytes) {
    await discardResponse(response);
    throw new Error('安装包超过 4 GB，已取消下载。');
  }
  if (!response.body) throw new Error('下载失败：服务器没有返回文件内容。');

  await mkdir(options.tempDir, { recursive: true });
  const localPath = path.join(
    options.tempDir,
    `${Date.now()}-${randomUUID()}.${kind}`
  );
  const fileName = displayPackageName(finalUrl, contentDisposition, kind);
  let received = 0;
  let lastProgressAt = 0;
  const reportDownload = (force = false) => {
    const now = Date.now();
    if (!force && now - lastProgressAt < 150) return;
    lastProgressAt = now;
    options.onProgress?.({ phase: 'downloading', received, total });
  };

  try {
    options.onProgress?.({ phase: 'downloading', received: 0, total });
    const monitor = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        received += chunk.length;
        if (received > maxBytes) {
          callback(new Error('安装包超过 4 GB，已取消下载。'));
          return;
        }
        reportDownload();
        callback(null, chunk);
      }
    });

    await pipeline(
      Readable.fromWeb(response.body as unknown as WebReadableStream<Uint8Array>),
      monitor,
      createWriteStream(localPath)
    );
    reportDownload(true);

    const fileStat = await stat(localPath);
    if (!fileStat.size) throw new Error('下载失败：安装包为空。');
    await assertZipPackage(localPath);

    return await runPackageInstall({
      platform: options.platform,
      kind,
      filePath: localPath,
      fileName,
      bytes: fileStat.size,
      runCommand: options.runCommand,
      onProgress: options.onProgress,
      installTimeoutMs: options.installTimeoutMs
    });
  } finally {
    await rm(localPath, { force: true }).catch(() => undefined);
  }
}
