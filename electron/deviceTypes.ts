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
