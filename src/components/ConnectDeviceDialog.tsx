import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { DeviceInfo, DevicePlatform } from '../types';
import { redact } from '../lib/redact';

interface Props {
  onClose: () => void;
  onDevices: (devices: DeviceInfo[], deviceId?: string) => void;
  onNotify: (message: string) => void;
}

function errText(error: unknown) {
  const message = error instanceof Error ? error.message : String(error ?? '未知错误');
  return message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '');
}

function platformLabel(platform: DevicePlatform) {
  return platform === 'harmony' ? 'HarmonyOS' : 'Android';
}

export default function ConnectDeviceDialog({ onClose, onDevices, onNotify }: Props) {
  const [platform, setPlatform] = useState<DevicePlatform>('android');
  const [address, setAddress] = useState('');
  const [pairing, setPairing] = useState(false);
  const [pairAddress, setPairAddress] = useState('');
  const [pairCode, setPairCode] = useState('');
  const [disconnected, setDisconnected] = useState<DeviceInfo[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const addressRef = useRef<HTMLInputElement>(null);

  const loadDisconnected = useCallback(async () => {
    setDisconnected(await window.api.listDisconnectedDevices());
  }, []);

  useEffect(() => {
    addressRef.current?.focus();
    void loadDisconnected().catch((err) => setError(errText(err)));
  }, [loadDisconnected]);

  const close = useCallback(() => {
    if (!busy) onClose();
  }, [busy, onClose]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) close();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [close, busy]);

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (busy) return;

    setError('');
    if (!address.trim()) {
      setError('请输入调试地址。');
      addressRef.current?.focus();
      return;
    }
    if (platform === 'android' && pairing && (!pairAddress.trim() || !pairCode.trim())) {
      setError('请输入配对地址和 6 位配对码。');
      return;
    }

    setBusy(true);
    try {
      const result = await window.api.connectDevice({
        platform,
        address: address.trim(),
        pairAddress: platform === 'android' && pairing ? pairAddress.trim() : undefined,
        pairCode: platform === 'android' && pairing ? pairCode.trim() : undefined
      });
      if (!result.ok) {
        onDevices(result.devices);
        setError(result.detail || '连接失败');
        return;
      }

      const device = result.devices.find((item) => item.id === result.deviceId);
      onDevices(result.devices, result.deviceId);
      onNotify(
        `已连接 ${platformLabel(platform)} 设备${
          device ? `：${redact(device.model || device.serial)}` : ''
        }`
      );
      onClose();
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  };

  const refresh = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const [devices, paused] = await Promise.all([
        window.api.listDevices(),
        window.api.listDisconnectedDevices()
      ]);
      onDevices(devices);
      setDisconnected(paused);
      onNotify(devices.length ? `已扫描到 ${devices.length} 台设备` : '未检测到在线设备');
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  };

  const resume = async (device: DeviceInfo) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await window.api.resumeDevice(device.id);
      if (!result.ok) {
        onDevices(result.devices);
        setDisconnected(await window.api.listDisconnectedDevices());
        setError(result.detail || '重新连接失败');
        return;
      }

      onDevices(result.devices, result.deviceId ?? device.id);
      onNotify(`已重新连接 ${redact(device.model || device.serial)}`);
      onClose();
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (!busy && event.target === event.currentTarget) close();
      }}
    >
      <form
        className="install-dialog connect-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="connect-dialog-title"
        onSubmit={submit}
      >
        <header className="install-head">
          <div>
            <h2 className="install-title" id="connect-dialog-title">
              连接设备
            </h2>
            <div className="install-subtitle">通过无线调试接入手机，或恢复已断开的设备</div>
          </div>
          <button
            type="button"
            className="install-close"
            onClick={close}
            disabled={busy}
            aria-label="关闭"
            title="关闭"
          >
            ×
          </button>
        </header>

        <div className="install-body">
          {disconnected.length > 0 && (
            <section className="install-auth">
              <div className="install-section-head">
                <span>已断开的设备</span>
                <span className="muted">本次运行</span>
              </div>
              <div className="connect-device-list">
                {disconnected.map((device) => (
                  <div className="connect-device" key={device.id}>
                    <span className={`platform-badge ${device.platform}`}>
                      {platformLabel(device.platform)}
                    </span>
                    <div className="connect-device-main">
                      <span className="connect-device-name">
                        {redact(device.model || device.serial)}
                      </span>
                      <span className="connect-device-meta">{redact(device.serial)}</span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void resume(device)}
                      disabled={busy}
                    >
                      重新连接
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          <div className="connect-platform">
            <span className="install-label">无线连接</span>
            <div className="segmented" role="group" aria-label="设备平台">
              <button
                type="button"
                className={platform === 'android' ? 'active' : ''}
                onClick={() => {
                  setPlatform('android');
                  setError('');
                }}
                disabled={busy}
                aria-pressed={platform === 'android'}
              >
                Android
              </button>
              <button
                type="button"
                className={platform === 'harmony' ? 'active' : ''}
                onClick={() => {
                  setPlatform('harmony');
                  setError('');
                }}
                disabled={busy}
                aria-pressed={platform === 'harmony'}
              >
                HarmonyOS
              </button>
            </div>
          </div>

          <label className="install-field">
            <span className="install-label">
              调试地址 <span className="install-required">*</span>
            </span>
            <input
              ref={addressRef}
              className="input install-input"
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              placeholder={platform === 'harmony' ? '192.168.1.8:8710' : '192.168.1.8:5555'}
              disabled={busy}
              spellCheck={false}
              autoComplete="off"
            />
            <span className="install-hint">
              {platform === 'harmony'
                ? '在手机开启无线调试 / HDC TCP 连接后，输入 IP:端口。'
                : '使用“无线调试”页面显示的 IP 地址和连接端口，不是配对端口。'}
            </span>
          </label>

          {platform === 'android' && (
            <section className="install-auth">
              <label className="install-check">
                <input
                  type="checkbox"
                  checked={pairing}
                  onChange={(event) => setPairing(event.target.checked)}
                  disabled={busy}
                />
                首次连接，需要配对（Android 11+）
              </label>
              {pairing && (
                <div className="install-auth-grid">
                  <label className="install-field">
                    <span className="install-label">配对地址</span>
                    <input
                      className="input"
                      value={pairAddress}
                      onChange={(event) => setPairAddress(event.target.value)}
                      placeholder="192.168.1.8:37123"
                      disabled={busy}
                      spellCheck={false}
                      autoComplete="off"
                    />
                  </label>
                  <label className="install-field">
                    <span className="install-label">配对码</span>
                    <input
                      className="input"
                      value={pairCode}
                      onChange={(event) => setPairCode(event.target.value)}
                      placeholder="6 位数字"
                      inputMode="numeric"
                      maxLength={6}
                      disabled={busy}
                      autoComplete="off"
                    />
                  </label>
                </div>
              )}
              <span className="install-hint">
                {pairing
                  ? '配对成功后会自动使用上面的调试地址连接；配对端口与连接端口不同，请以手机页面为准。'
                  : '已配对过的设备可直接连接；若提示未授权，请先在手机“无线调试”中完成配对。'}
              </span>
            </section>
          )}

          {error && (
            <div className="install-error" role="alert">
              {error}
            </div>
          )}
        </div>

        <footer className="install-actions">
          <button
            type="button"
            className="btn connect-refresh"
            onClick={() => void refresh()}
            disabled={busy}
          >
            重新扫描
          </button>
          <button type="button" className="btn" onClick={close} disabled={busy}>
            取消
          </button>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={busy || !address.trim()}
          >
            {busy ? '连接中…' : '连接'}
          </button>
        </footer>
      </form>
    </div>
  );
}
