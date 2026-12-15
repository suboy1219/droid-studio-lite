import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type {
  DeviceInfo,
  InstallPackageKind,
  InstallPackageRequest,
  InstallProgress,
  InstallResult,
  LocalPackageFile
} from '../types';
import { redact } from '../lib/redact';
import { cacheInstallUrl, loadCachedInstallUrl } from '../lib/installUrlCache';

interface Props {
  device: DeviceInfo | null;
  onClose: () => void;
  onNotify: (message: string) => void;
}

type Phase = 'idle' | 'downloading' | 'installing' | 'done' | 'error';
type InstallSource = 'local' | 'url';

function errText(error: unknown) {
  const message = error instanceof Error ? error.message : String(error ?? '未知错误');
  return message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '');
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export default function InstallPackageDialog({ device, onClose, onNotify }: Props) {
  const [source, setSource] = useState<InstallSource>('local');
  const [url, setUrl] = useState(loadCachedInstallUrl);
  const [localFile, setLocalFile] = useState<LocalPackageFile | null>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState<Phase>('idle');
  const [progress, setProgress] = useState<InstallProgress | null>(null);
  const [error, setError] = useState('');
  const [result, setResult] = useState<InstallResult | null>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  const pickRef = useRef<HTMLButtonElement>(null);

  const kind: InstallPackageKind | null = device
    ? device.platform === 'harmony'
      ? 'hap'
      : 'apk'
    : null;
  const deviceReady = device?.state === 'device';
  const lastKindRef = useRef(kind);

  const close = useCallback(() => {
    if (busy) return;
    if (result) onNotify(`已安装 ${result.fileName}`);
    onClose();
  }, [busy, result, onNotify, onClose]);

  useEffect(() => {
    const off = window.api.onInstallProgress((next) => {
      setProgress(next);
      setPhase(next.phase);
    });
    return off;
  }, []);

  useEffect(() => {
    if (busy) return;
    if (source === 'url') urlRef.current?.focus();
    else pickRef.current?.focus();
  }, [source]);

  useEffect(() => {
    if (lastKindRef.current && kind && lastKindRef.current !== kind) {
      setLocalFile(null);
      setError('');
    }
    lastKindRef.current = kind;
  }, [kind]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) close();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [close]);

  const pickLocalFile = async () => {
    if (busy || result || !device || !kind) return;
    setError('');
    try {
      const picked = await window.api.pickInstallPackage(device.platform);
      if (!picked) return;
      const name = picked.name.toLowerCase();
      if (!name.endsWith(`.${kind}`)) {
        const actualKind = name.endsWith('.hap')
          ? 'hap'
          : name.endsWith('.apk')
            ? 'apk'
            : null;
        setError(
          actualKind
            ? `当前设备需要 .${kind} 安装包，但选择的文件是 .${actualKind}。请切换到对应设备或更换文件。`
            : `请选择 .${kind} 安装包。`
        );
        return;
      }
      setLocalFile(picked);
    } catch (err) {
      setError(errText(err));
    }
  };

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (busy) return;

    setError('');
    setResult(null);
    if (!device) {
      setError('请先连接并选择设备。');
      return;
    }
    if (!deviceReady) {
      setError('当前设备未就绪，请确认 USB 调试已授权且设备在线。');
      return;
    }

    const fromUrl = source === 'url';
    let request: InstallPackageRequest;
    if (fromUrl) {
      if (!url.trim()) {
        setError('请输入安装包下载地址。');
        urlRef.current?.focus();
        return;
      }
      cacheInstallUrl(url);
      request = {
        deviceId: device.id,
        url: url.trim(),
        username: username.trim() || undefined,
        password: password || undefined
      };
    } else {
      if (!localFile) {
        setError(`请选择本地 .${kind ?? 'apk'} 安装包。`);
        pickRef.current?.focus();
        return;
      }
      request = {
        deviceId: device.id,
        filePath: localFile.path
      };
    }

    setBusy(true);
    if (fromUrl) {
      setPhase('downloading');
      setProgress({ phase: 'downloading', received: 0, total: null });
    } else {
      setPhase('installing');
      setProgress({ phase: 'installing' });
    }
    try {
      const installed = await window.api.installPackage(request);
      setResult(installed);
      setPhase('done');
      if (fromUrl) setPassword('');
    } catch (err) {
      setError(errText(err));
      setPhase('error');
    } finally {
      setBusy(false);
    }
  };

  const percent =
    progress?.received != null && progress.total
      ? Math.min(100, Math.round((progress.received / progress.total) * 100))
      : null;
  const downloadedText = progress?.received != null ? formatBytes(progress.received) : '';
  const totalText = progress?.total ? formatBytes(progress.total) : '';
  const phaseLabel =
    phase === 'downloading'
      ? percent != null
        ? `正在下载 ${percent}%`
        : '正在下载安装包…'
      : phase === 'installing'
        ? '正在安装到设备…'
        : phase === 'done'
          ? '安装完成'
          : phase === 'error'
            ? '安装未完成'
            : '';

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (!busy && event.target === event.currentTarget) close();
      }}
    >
      <form
        className="install-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="install-dialog-title"
        onSubmit={submit}
      >
        <header className="install-head">
          <div>
            <h2 className="install-title" id="install-dialog-title">
              安装 APK / HAP
            </h2>
            <div className="install-subtitle">
              选择本地安装包，或从 URL 下载后覆盖安装到当前设备
            </div>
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
          <div className="install-target">
            {device?.platform && (
              <span className={`platform-badge ${device.platform}`}>
                {device.platform === 'harmony' ? 'HarmonyOS' : 'Android'}
              </span>
            )}
            <div className="install-target-main">
              <span className="install-target-name">
                {device
                  ? redact(device.model || device.serial)
                  : '未连接设备'}
              </span>
              <span className="install-target-meta">
                {device
                  ? redact(device.serial)
                  : '连接设备后即可选择或下载安装包'}
              </span>
            </div>
            {kind && <span className="install-kind">{kind.toUpperCase()}</span>}
          </div>

          {device && !deviceReady && (
            <div className="install-warning">
              设备状态为 {device.state}，安装前请先完成 USB 调试授权。
            </div>
          )}

          <div className="segmented install-source" role="group" aria-label="安装来源">
            <button
              type="button"
              className={source === 'local' ? 'active' : ''}
              onClick={() => {
                setSource('local');
                setError('');
              }}
              disabled={busy || Boolean(result)}
            >
              本地文件
            </button>
            <button
              type="button"
              className={source === 'url' ? 'active' : ''}
              onClick={() => {
                setSource('url');
                setError('');
              }}
              disabled={busy || Boolean(result)}
            >
              下载 URL
            </button>
          </div>

          {source === 'local' ? (
            <div className="install-field">
              <span className="install-label">
                本地安装包 <span className="install-required">*</span>
              </span>
              <div className="install-local-row">
                <div
                  className={`install-local-file ${localFile ? 'selected' : ''}`}
                  title={localFile?.path}
                >
                  <span className="install-local-name">
                    {localFile ? localFile.name : '尚未选择文件'}
                  </span>
                  <span className="install-local-meta">
                    {localFile
                      ? `${formatBytes(localFile.bytes)} · ${localFile.path}`
                      : `支持 .${kind ?? 'apk'} 安装包`}
                  </span>
                </div>
                <button
                  ref={pickRef}
                  type="button"
                  className="btn"
                  onClick={() => void pickLocalFile()}
                  disabled={busy || Boolean(result) || !device}
                >
                  {localFile ? '更换文件…' : '选择文件…'}
                </button>
              </div>
              <span className="install-hint">
                {`仅支持当前设备对应的 .${kind ?? 'apk'} 文件；直接使用本地文件安装，不会修改或删除原文件。`}
              </span>
            </div>
          ) : (
            <>
              <label className="install-field">
                <span className="install-label">
                  安装包 URL <span className="install-required">*</span>
                </span>
                <input
                  ref={urlRef}
                  className="input install-input"
                  value={url}
                  onChange={(event) => {
                    setUrl(event.target.value);
                    setError('');
                  }}
                  placeholder={
                    kind === 'hap'
                      ? 'https://example.com/builds/app.hap'
                      : 'https://example.com/builds/app.apk'
                  }
                  disabled={busy || Boolean(result)}
                  spellCheck={false}
                  autoComplete="off"
                />
                <span className="install-hint">
                  {`URL 需直接返回安装包；扩展名或 Content-Disposition 应包含 .${
                    kind ?? 'apk'
                  }。会自动记住最近一次使用的 URL（仅一条），不保存认证信息。`}
                </span>
              </label>

              <section className="install-auth">
                <div className="install-section-head">
                  <span>下载认证</span>
                  <span className="muted">可选 · HTTP Basic</span>
                </div>
                <div className="install-auth-grid">
                  <label className="install-field">
                    <span className="install-label">用户名</span>
                    <input
                      className="input"
                      value={username}
                      onChange={(event) => {
                        setUsername(event.target.value);
                        setError('');
                      }}
                      disabled={busy || Boolean(result)}
                      spellCheck={false}
                      autoComplete="off"
                    />
                  </label>
                  <label className="install-field">
                    <span className="install-label">密码</span>
                    <input
                      className="input"
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(event) => {
                        setPassword(event.target.value);
                        setError('');
                      }}
                      disabled={busy || Boolean(result)}
                      autoComplete="off"
                    />
                  </label>
                </div>
                <label className="install-check">
                  <input
                    type="checkbox"
                    checked={showPassword}
                    onChange={(event) => setShowPassword(event.target.checked)}
                    disabled={busy || Boolean(result)}
                  />
                  显示密码
                </label>
                <span className="install-hint">
                  凭据仅用于本次下载，不会保存。Jenkins 等系统可将 API Token 作为密码。
                </span>
              </section>
            </>
          )}

          {(busy || result) && (
            <div className={`install-progress ${phase}`} aria-live="polite">
              <div className="install-progress-head">
                <span>{phaseLabel}</span>
                {phase === 'downloading' && percent != null && (
                  <span className="install-progress-number">{percent}%</span>
                )}
              </div>
              <div
                className={`install-progress-track ${
                  phase === 'downloading' && percent == null ? 'indeterminate' : ''
                } ${phase === 'installing' ? 'indeterminate' : ''}`}
              >
                <div
                  className="install-progress-bar"
                  style={{
                    width:
                      phase === 'done'
                        ? '100%'
                        : phase === 'downloading' && percent != null
                          ? `${Math.max(2, percent)}%`
                          : undefined
                  }}
                />
              </div>
              {phase === 'downloading' && (
                <div className="install-progress-meta">
                  {downloadedText}
                  {totalText ? ` / ${totalText}` : ''}
                </div>
              )}
              {result && (
                <div className="install-success">
                  <span className="install-success-icon">✓</span>
                  <span>
                    已安装 {result.fileName}（{formatBytes(result.bytes)}）
                  </span>
                </div>
              )}
            </div>
          )}

          {error && (
            <div className="install-error" role="alert">
              {error}
            </div>
          )}
        </div>

        <footer className="install-actions">
          <button type="button" className="btn" onClick={close} disabled={busy}>
            {result ? '完成' : '取消'}
          </button>
          {!result && (
            <button
              type="submit"
              className="btn btn-primary"
              disabled={
                busy ||
                !deviceReady ||
                (source === 'local' ? !localFile : !url.trim())
              }
            >
              {busy ? '处理中…' : source === 'local' ? '安装到设备' : '下载并安装'}
            </button>
          )}
        </footer>
      </form>
    </div>
  );
}
