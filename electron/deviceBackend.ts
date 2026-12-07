import { listDevices as listAndroidDevices } from './adb';
import { listHdcDevices } from './hdc';
import { makeDeviceId, parseDeviceId } from './parsers';
import type { DeviceInfo } from './deviceTypes';

export { makeDeviceId, parseDeviceId };
export type { DeviceInfo };

export async function listAllDevices(userDataDir: string): Promise<DeviceInfo[]> {
  const [android, harmony] = await Promise.all([
    listAndroidDevices(userDataDir).catch(() => []),
    listHdcDevices(userDataDir).catch(() => [])
  ]);

  // HarmonyOS 4 及应用兼容设备可能同时出现在 adb 与 hdc 中，优先保留 adb。
  const androidSerials = new Set(android.map((device) => device.serial));
  const devices = [...android, ...harmony.filter((device) => !androidSerials.has(device.serial))];
  devices.sort((a, b) => Number(b.state === 'device') - Number(a.state === 'device'));
  return devices;
}
