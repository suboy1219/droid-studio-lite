import { adbExec } from './adb';
import { hdcExec } from './hdc';
import {
  normalizePairingCode,
  parseAdbPairResult,
  parseDeviceAddress,
  parseWirelessConnectResult
} from './parsers';
import type { DevicePlatform } from './deviceTypes';

export interface WirelessConnectRequest {
  platform: DevicePlatform;
  address: string;
  pairAddress?: string;
  pairCode?: string;
}

export interface ConnectionResult {
  ok: boolean;
  serial: string;
  detail: string;
}

function mergeOutput(result: { stdout: string; stderr: string }): string {
  return [result.stdout.trim(), result.stderr.trim()].filter(Boolean).join('\n');
}

export async function connectWirelessDevice(
  userDataDir: string,
  request: WirelessConnectRequest
): Promise<ConnectionResult> {
  const target = parseDeviceAddress(request.address);
  let paired = false;

  if (request.pairAddress?.trim() || request.pairCode?.trim()) {
    if (request.platform !== 'android') {
      throw new Error('仅 Android 无线调试需要配对');
    }
    if (!request.pairAddress?.trim() || !request.pairCode?.trim()) {
      throw new Error('请同时填写配对地址和配对码');
    }
    const pairTarget = parseDeviceAddress(request.pairAddress);
    if (!pairTarget.port) throw new Error('配对地址需要包含端口');

    const result = await adbExec(
      userDataDir,
      ['pair', pairTarget.text, normalizePairingCode(request.pairCode)],
      undefined,
      30000
    );
    const detail = mergeOutput(result);
    const outcome = parseAdbPairResult(detail, result.code);
    if (!outcome.ok) {
      return {
        ok: false,
        serial: target.text,
        detail: detail
          ? `配对失败：${detail}`
          : '配对失败，请检查配对地址、端口和配对码'
      };
    }
    paired = true;
  }

  const result =
    request.platform === 'harmony'
      ? await hdcExec(userDataDir, ['tconn', target.text], undefined, 20000)
      : await adbExec(userDataDir, ['connect', target.text], undefined, 20000);
  const detail = mergeOutput(result);
  const outcome = parseWirelessConnectResult(request.platform, detail, result.code);
  const connectedSerial = detail.match(/connected to\s+(\S+)/i)?.[1] ?? target.text;
  return {
    ok: outcome.ok,
    serial: connectedSerial,
    detail: outcome.ok
      ? outcome.detail
      : `${paired ? '配对成功，但连接失败：' : ''}${
          outcome.detail || '连接失败，请检查地址和端口'
        }`
  };
}

export async function disconnectWirelessDevice(
  userDataDir: string,
  platform: DevicePlatform,
  serial: string
): Promise<ConnectionResult> {
  const target = parseDeviceAddress(serial);
  const result =
    platform === 'harmony'
      ? await hdcExec(userDataDir, ['tconn', target.text, '-remove'], undefined, 15000)
      : await adbExec(userDataDir, ['disconnect', target.text], undefined, 15000);
  const detail = mergeOutput(result);
  const failed = /\[fail\]|fail|error|refused|timed out|unable|cannot|no route|unknown host/i.test(
    detail
  );
  const alreadyGone = /not found|not founded|not connected/i.test(detail);
  const ok = result.code === 0 && (!failed || alreadyGone);
  return {
    ok,
    serial: target.text,
    detail: detail || (ok ? '已断开' : '断开失败')
  };
}
