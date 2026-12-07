import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DeviceInfo, RemoteEntry } from '../types';

interface Props {
  device: DeviceInfo | null;
  jumpPath: string | null;
  onOpenFile: (entry: RemoteEntry, bundle?: string) => void;
  onNotify: (message: string) => void;
}

const SANDBOX_ROOT = './data/storage/el2/base';
const SANDBOX_SHORTCUTS = ['cache', 'files', 'preferences', 'temp', 'haps'];

const ANDROID_SHORTCUTS = [
  '/sdcard',
  '/sdcard/Download',
  '/sdcard/Android/data',
  '/data/local/tmp',
  '/system/app'
];

const HARMONY_SHORTCUTS = [
  '/data/local/tmp',
  '/storage/media/100/local/files/Docs',
  '/storage/media/100/local/files/Download'
];

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function parentOf(dir: string) {
  if (dir === '/' || !dir) return '/';
  const trimmed = dir.replace(/\/+$/, '');
  const idx = trimmed.lastIndexOf('/');
  return idx <= 0 ? '/' : trimmed.slice(0, idx);
}

function shortcutLabel(path: string) {
  if (path.startsWith('/sdcard')) return path.replace('/sdcard', 'SD');
  if (path.startsWith('/storage/media/100/local/files')) {
    return path.replace('/storage/media/100/local/files', '我的文件');
  }
  return path;
}

function errText(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '');
}

function sandboxError(error: unknown, bundle?: string) {
  const message = errText(error);
  if (bundle && /E003001|Invalid bundle name/i.test(message)) {
    return `应用沙箱不可访问：${bundle}\n仅 debug 签名的应用支持 hdc -b。`;
  }
  if (bundle && /permission denied|operation not permitted/i.test(message)) {
    return `${message}\n（请确认应用为 debug 签名，且沙箱目录可访问）`;
  }
  return message;
}

function normalizeSandboxPath(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return SANDBOX_ROOT;
  if (trimmed.startsWith('./')) return trimmed;
  if (trimmed.startsWith(SANDBOX_ROOT)) return trimmed;
  if (trimmed.startsWith('/data/storage/')) return `.${trimmed}`;
  return `${SANDBOX_ROOT}/${trimmed.replace(/^\/+/, '')}`;
}

export default function DeviceExplorer({ device, jumpPath, onOpenFile, onNotify }: Props) {
  const deviceId = device?.id ?? '';
  const platform = device?.platform ?? 'android';
  const normalHome = platform === 'harmony' ? '/data/local/tmp' : '/sdcard';

  const [sandboxBundle, setSandboxBundle] = useState<string | null>(null);
  const [sandboxPicker, setSandboxPicker] = useState(false);
  const [appList, setAppList] = useState<string[]>([]);
  const [appFilter, setAppFilter] = useState('');
  const [loadingApps, setLoadingApps] = useState(false);

  const bundle = sandboxBundle ?? undefined;
  const home = sandboxBundle ? SANDBOX_ROOT : normalHome;
  const shortcuts = useMemo(() => {
    if (sandboxBundle) {
      return SANDBOX_SHORTCUTS.map((name) => ({
        label: name,
        path: `${SANDBOX_ROOT}/${name}`
      }));
    }
    const paths = platform === 'harmony' ? HARMONY_SHORTCUTS : ANDROID_SHORTCUTS;
    return paths.map((path) => ({ label: shortcutLabel(path), path }));
  }, [sandboxBundle, platform]);

  const [cwd, setCwd] = useState(home);
  const [entries, setEntries] = useState<RemoteEntry[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [pathInput, setPathInput] = useState(home);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const requestRef = useRef(0);

  const load = useCallback(
    async (dir: string) => {
      if (!deviceId) {
        setEntries([]);
        return;
      }
      const activeBundle = sandboxBundle ?? undefined;
      const request = ++requestRef.current;
      setLoading(true);
      setError('');
      try {
        const list = await window.api.fsList(deviceId, dir, activeBundle);
        if (request !== requestRef.current) return;
        setEntries(list);
        setCwd(dir);
        setPathInput(dir);
        setSelected(null);
      } catch (err) {
        if (request !== requestRef.current) return;
        setEntries([]);
        setCwd(dir);
        setPathInput(dir);
        setSelected(null);
        setError(sandboxError(err, activeBundle));
      } finally {
        if (request === requestRef.current) setLoading(false);
      }
    },
    [deviceId, sandboxBundle]
  );

  useEffect(() => {
    if (!deviceId) {
      setEntries([]);
      setError('');
      setCwd(normalHome);
      setPathInput(normalHome);
      setSelected(null);
      return;
    }

    if (sandboxBundle) {
      void load(SANDBOX_ROOT);
      return;
    }

    let cancelled = false;
    const request = ++requestRef.current;
    const candidates =
      platform === 'harmony' ? [normalHome, '/storage/media/100/local/files/Docs'] : [normalHome];
    setLoading(true);
    setError('');
    setSelected(null);
    setCreating(false);
    setNewName('');

    void (async () => {
      let lastError = '';
      for (const candidate of candidates) {
        try {
          const list = await window.api.fsList(deviceId, candidate);
          if (cancelled || request !== requestRef.current) return;
          setEntries(list);
          setCwd(candidate);
          setPathInput(candidate);
          setSelected(null);
          return;
        } catch (err) {
          if (!lastError) lastError = errText(err);
        }
      }
      if (cancelled || request !== requestRef.current) return;
      setEntries([]);
      setCwd(candidates[0]);
      setPathInput(candidates[0]);
      setSelected(null);
      setError(lastError);
    })().finally(() => {
      if (!cancelled && request === requestRef.current) setLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [deviceId, platform, normalHome, sandboxBundle, load]);

  useEffect(() => {
    if (jumpPath && !sandboxBundle) void load(jumpPath);
  }, [jumpPath, sandboxBundle, load]);

  const crumbs = useMemo(() => {
    if (sandboxBundle) {
      const root = SANDBOX_ROOT.replace(/\/+$/, '');
      const relative = cwd.startsWith(root) ? cwd.slice(root.length) : '';
      const parts = relative.split('/').filter(Boolean);
      const result: { label: string; path: string }[] = [{ label: '沙箱', path: root }];
      let acc = root;
      for (const part of parts) {
        acc += `/${part}`;
        result.push({ label: part, path: acc });
      }
      return result;
    }

    const parts = cwd.split('/').filter(Boolean);
    const result: { label: string; path: string }[] = [{ label: '/', path: '/' }];
    let acc = '';
    for (const part of parts) {
      acc += `/${part}`;
      result.push({ label: part, path: acc });
    }
    return result;
  }, [cwd, sandboxBundle]);

  const selectedEntry = entries.find((entry) => entry.path === selected) ?? null;

  const activate = (entry: RemoteEntry) => {
    if (entry.isDir) void load(entry.path);
    else onOpenFile(entry, bundle);
  };

  const doRefresh = () => void load(cwd);

  const doUp = () => {
    if (sandboxBundle) {
      if (cwd === SANDBOX_ROOT) return;
      const parent = parentOf(cwd);
      void load(parent.startsWith(SANDBOX_ROOT) ? parent : SANDBOX_ROOT);
      return;
    }
    void load(parentOf(cwd));
  };

  const doCreate = async () => {
    const name = newName.trim();
    if (!name) {
      setCreating(false);
      return;
    }
    const target = cwd.endsWith('/') ? `${cwd}${name}` : `${cwd}/${name}`;
    try {
      await window.api.fsMkdir(deviceId, target, bundle);
      setCreating(false);
      setNewName('');
      await load(cwd);
      onNotify(`已创建 ${name}`);
    } catch (err) {
      onNotify(`创建失败：${sandboxError(err, bundle)}`);
    }
  };

  const doDownload = async () => {
    if (!selected) return;
    try {
      const result = await window.api.fsPull(deviceId, selected, bundle);
      if (result.ok) onNotify(`已下载到 ${result.output ?? ''}`);
    } catch (err) {
      onNotify(`下载失败：${sandboxError(err, bundle)}`);
    }
  };

  const doUpload = async () => {
    try {
      const result = await window.api.fsPush(deviceId, cwd, bundle);
      if (result.ok) {
        onNotify('上传完成');
        await load(cwd);
      }
    } catch (err) {
      onNotify(`上传失败：${sandboxError(err, bundle)}`);
    }
  };

  const doDelete = async () => {
    if (!selectedEntry) return;
    if (!window.confirm(`确定删除 ${selectedEntry.name} 吗？此操作不可撤销。`)) return;
    try {
      await window.api.fsDelete(deviceId, [selectedEntry.path], bundle);
      onNotify(`已删除 ${selectedEntry.name}`);
      await load(cwd);
    } catch (err) {
      onNotify(`删除失败：${sandboxError(err, bundle)}`);
    }
  };

  const toggleSandboxPicker = useCallback(async () => {
    const next = !sandboxPicker;
    setSandboxPicker(next);
    if (!next) return;
    if (sandboxBundle) setAppFilter(sandboxBundle);
    if (appList.length || loadingApps) return;
    setLoadingApps(true);
    try {
      const apps = await window.api.listApps(deviceId);
      setAppList(apps);
      if (!apps.length) onNotify('未读取到应用列表，可直接输入 bundleName');
    } catch (err) {
      onNotify(`读取应用列表失败：${errText(err)}`);
    } finally {
      setLoadingApps(false);
    }
  }, [sandboxPicker, sandboxBundle, appList.length, loadingApps, deviceId, onNotify]);

  const openSandbox = () => {
    const next = appFilter.trim();
    if (!next) return;
    setSandboxBundle(next);
    setSandboxPicker(false);
    setError('');
    setSelected(null);
  };

  const exitSandbox = () => {
    setSandboxBundle(null);
    setSandboxPicker(false);
    setAppFilter('');
    setError('');
    setSelected(null);
  };

  const submitPath = () => {
    if (sandboxBundle) {
      void load(normalizeSandboxPath(pathInput));
      return;
    }
    const next = pathInput.startsWith('/') ? pathInput : `/${pathInput}`;
    void load(next);
  };

  if (!device) {
    return <div className="explorer-empty">连接设备后可浏览文件</div>;
  }

  return (
    <div className="explorer-inner">
      <div className="explorer-head">
        <div className="explorer-title">Device Explorer</div>
        <div className="explorer-tools">
          {platform === 'harmony' && (
            <button
              className={`icon-btn ${sandboxBundle ? 'icon-active' : ''}`}
              onClick={() => void toggleSandboxPicker()}
              title="浏览应用沙箱（仅 debug 签名）"
            >
              📦
            </button>
          )}
          <button className="icon-btn" onClick={doUp} title="上一级">
            ↑
          </button>
          <button className="icon-btn" onClick={doRefresh} title="刷新">
            ⟳
          </button>
          <button className="icon-btn" onClick={() => setCreating(true)} title="新建文件夹">
            ＋
          </button>
          <button
            className="icon-btn"
            onClick={doDownload}
            disabled={!selected}
            title="下载到本地"
          >
            ⬇
          </button>
          <button className="icon-btn" onClick={doUpload} title="上传文件">
            ⬆
          </button>
          <button
            className="icon-btn icon-danger"
            onClick={doDelete}
            disabled={!selectedEntry}
            title="删除"
          >
            🗑
          </button>
        </div>
      </div>

      {sandboxPicker && (
        <div className="sandbox-panel">
          <div className="sandbox-panel-title">
            <span>应用沙箱</span>
            <span className="muted">仅 debug 签名</span>
          </div>
          <input
            className="input input-sm"
            list="sandbox-apps"
            placeholder="输入或选择 bundleName"
            value={appFilter}
            onChange={(event) => setAppFilter(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') openSandbox();
              if (event.key === 'Escape') setSandboxPicker(false);
            }}
            spellCheck={false}
            autoFocus
          />
          <datalist id="sandbox-apps">
            {appList.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
          <div className="sandbox-panel-foot">
            <span className="muted">
              {loadingApps ? '读取应用列表…' : `${appList.length} 个已安装应用`}
            </span>
            <button className="btn btn-sm" onClick={openSandbox} disabled={!appFilter.trim()}>
              打开沙箱
            </button>
          </div>
          <div className="sandbox-tip">
            release 应用不可访问；debug 应用的缓存通常在 cache 目录。
          </div>
        </div>
      )}

      {sandboxBundle && (
        <div className="sandbox-active">
          <span className="sandbox-badge">APP</span>
          <span className="sandbox-name" title={sandboxBundle}>
            {sandboxBundle}
          </span>
          <button className="sandbox-exit" onClick={exitSandbox}>
            退出
          </button>
        </div>
      )}

      <div className="explorer-path">
        <input
          className="input input-sm"
          value={pathInput}
          onChange={(event) => setPathInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') submitPath();
          }}
          placeholder={sandboxBundle ? '沙箱路径，如 cache 或 ./data/storage/el2/base' : ''}
          spellCheck={false}
        />
      </div>

      <div className="explorer-crumbs">
        {crumbs.map((crumb, index) => (
          <span key={crumb.path} className="crumb-wrap">
            {index > 0 && <span className="crumb-sep">/</span>}
            <button className="crumb" onClick={() => void load(crumb.path)}>
              {crumb.label}
            </button>
          </span>
        ))}
      </div>

      <div className="explorer-shortcuts">
        {shortcuts.map((shortcut) => (
          <button
            key={shortcut.path}
            className="shortcut"
            onClick={() => void load(shortcut.path)}
            title={shortcut.path}
          >
            {shortcut.label}
          </button>
        ))}
      </div>

      {creating && (
        <div className="inline-create">
          <input
            className="input input-sm"
            autoFocus
            placeholder="文件夹名称"
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void doCreate();
              if (event.key === 'Escape') {
                setCreating(false);
                setNewName('');
              }
            }}
          />
          <button className="btn btn-sm" onClick={() => void doCreate()}>
            确定
          </button>
        </div>
      )}

      <div className="explorer-list">
        {loading && <div className="explorer-hint">正在读取…</div>}
        {!loading && error && <div className="explorer-error">{error}</div>}
        {!loading && !error && !entries.length && (
          <div className="explorer-hint">空目录</div>
        )}
        {entries.map((entry) => (
          <div
            key={entry.path}
            className={`file-row ${selected === entry.path ? 'selected' : ''}`}
            onClick={() => setSelected(entry.path)}
            onDoubleClick={() => activate(entry)}
            title={entry.isLink ? `${entry.path} → ${entry.target ?? ''}` : entry.path}
          >
            <span className="file-icon">
              {entry.isDir ? '📁' : entry.isLink ? '🔗' : '📄'}
            </span>
            <span className="file-name">{entry.name}</span>
            <span className="file-meta">{entry.isDir ? '' : formatSize(entry.size)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
