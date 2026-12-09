import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DeviceInfo, RemoteEntry } from '../types';

interface Props {
  device: DeviceInfo | null;
  jumpPath: string | null;
  onOpenFile: (entry: RemoteEntry, bundle?: string) => void;
  onNotify: (message: string) => void;
}

type TransferKind = 'upload' | 'download';

const SANDBOX_ROOT = './data/storage/el2/base';
const SANDBOX_SHORTCUTS = ['cache', 'files', 'preferences', 'temp', 'haps'];

const ANDROID_SHORTCUTS = [
  '/sdcard',
  '/sdcard/Download',
  '/sdcard/Android/data',
  '/data/local/tmp',
  '/system/app'
];

const ANDROID_APP_DATA_ROOT = '/sdcard/Android/data';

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
  const [appDropdown, setAppDropdown] = useState(false);
  const [appShowAll, setAppShowAll] = useState(true);
  const [appActive, setAppActive] = useState(0);
  const appComboRef = useRef<HTMLDivElement>(null);
  const appOptionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const appRequestRef = useRef(0);

  useEffect(() => {
    appRequestRef.current += 1;
    setSandboxBundle(null);
    setSandboxPicker(false);
    setAppDropdown(false);
    setAppFilter('');
    setAppList([]);
    setLoadingApps(false);
  }, [deviceId]);

  const filteredApps = useMemo(() => {
    if (appShowAll) return appList;
    const query = appFilter.trim().toLowerCase();
    if (!query) return appList;
    return appList.filter((name) => name.toLowerCase().includes(query));
  }, [appList, appFilter, appShowAll]);

  const openAppDropdown = useCallback(() => {
    setAppShowAll(true);
    const index = appList.indexOf(appFilter.trim());
    setAppActive(index >= 0 ? index : 0);
    setAppDropdown(true);
  }, [appList, appFilter]);

  useEffect(() => {
    if (!appDropdown) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!appComboRef.current?.contains(event.target as Node)) {
        setAppDropdown(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [appDropdown]);

  useEffect(() => {
    if (!appDropdown) return;
    appOptionRefs.current[appActive]?.scrollIntoView({ block: 'nearest' });
  }, [appActive, appDropdown]);

  const sandboxActive = platform === 'harmony' && Boolean(sandboxBundle);
  const bundle = sandboxActive ? sandboxBundle ?? undefined : undefined;
  const home = sandboxActive ? SANDBOX_ROOT : normalHome;
  const shortcuts = useMemo(() => {
    if (sandboxActive) {
      return SANDBOX_SHORTCUTS.map((name) => ({
        label: name,
        path: `${SANDBOX_ROOT}/${name}`
      }));
    }
    const paths = platform === 'harmony' ? HARMONY_SHORTCUTS : ANDROID_SHORTCUTS;
    return paths.map((path) => ({ label: shortcutLabel(path), path }));
  }, [sandboxActive, platform]);

  const [cwd, setCwd] = useState(home);
  const [entries, setEntries] = useState<RemoteEntry[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [pathInput, setPathInput] = useState(home);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [transfer, setTransfer] = useState<TransferKind | null>(null);
  const requestRef = useRef(0);

  const load = useCallback(
    async (dir: string) => {
      if (!deviceId) {
        setEntries([]);
        return;
      }
      const activeBundle = platform === 'harmony' ? sandboxBundle ?? undefined : undefined;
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
        let message = sandboxError(err, activeBundle);
        if (platform === 'android' && dir.startsWith(`${ANDROID_APP_DATA_ROOT}/`)) {
          if (/no such file|not found/i.test(message)) {
            message += '\n提示：该应用可能没有外部数据目录。';
          } else if (/permission denied|operation not permitted/i.test(message)) {
            message += '\n提示：部分 Android 版本会限制 adb 访问 /sdcard/Android/data。';
          }
        }
        setError(message);
      } finally {
        if (request === requestRef.current) setLoading(false);
      }
    },
    [deviceId, platform, sandboxBundle]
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

    if (sandboxActive) {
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
  }, [deviceId, platform, normalHome, sandboxActive, load]);

  useEffect(() => {
    if (jumpPath && !sandboxActive) void load(jumpPath);
  }, [jumpPath, sandboxActive, load]);

  const crumbs = useMemo(() => {
    if (sandboxActive) {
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
  }, [cwd, sandboxActive]);

  const selectedEntry = entries.find((entry) => entry.path === selected) ?? null;

  const activate = (entry: RemoteEntry) => {
    if (entry.isDir) void load(entry.path);
    else onOpenFile(entry, bundle);
  };

  const doRefresh = () => void load(cwd);

  const doUp = () => {
    if (sandboxActive) {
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
    const entry = selectedEntry;
    if (!entry || transfer) return;
    setTransfer('download');
    try {
      const result = await window.api.fsPull(deviceId, entry.path, bundle, entry.isDir);
      if (result.canceled) return;
      if (result.ok) {
        onNotify(
          result.localPath
            ? `已下载 ${entry.name} 到 ${result.localPath}`
            : `已下载 ${entry.name}`
        );
      } else {
        onNotify(`下载未完成：${entry.name}`);
      }
    } catch (err) {
      onNotify(`下载失败：${sandboxError(err, bundle)}`);
    } finally {
      setTransfer(null);
    }
  };

  const doUpload = async () => {
    if (transfer || !cwd) return;
    const targetDir = cwd;
    setTransfer('upload');
    try {
      const result = await window.api.fsPush(deviceId, targetDir, bundle);
      if (result.canceled) return;
      if (result.ok) {
        const count = result.files?.length ?? 0;
        onNotify(
          count
            ? `已上传 ${count} 个文件到 ${targetDir}`
            : `已上传到 ${targetDir}`
        );
        await load(targetDir);
      } else {
        onNotify('上传未完成');
      }
    } catch (err) {
      onNotify(`上传失败：${sandboxError(err, bundle)}`);
    } finally {
      setTransfer(null);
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
    if (!next) {
      setAppDropdown(false);
      return;
    }
    if (sandboxBundle) setAppFilter(sandboxBundle);
    if (appList.length || loadingApps) return;
    const request = ++appRequestRef.current;
    setLoadingApps(true);
    try {
      const apps = await window.api.listApps(deviceId);
      if (request !== appRequestRef.current) return;
      setAppList(apps);
      if (!apps.length) {
        onNotify(
          platform === 'android'
            ? '未读取到应用列表，可直接输入应用包名'
            : '未读取到应用列表，可直接输入 bundleName'
        );
      }
    } catch (err) {
      if (request !== appRequestRef.current) return;
      onNotify(`读取应用列表失败：${errText(err)}`);
    } finally {
      if (request === appRequestRef.current) setLoadingApps(false);
    }
  }, [
    sandboxPicker,
    sandboxBundle,
    appList.length,
    loadingApps,
    deviceId,
    platform,
    onNotify
  ]);

  const openSelectedApp = () => {
    const next = appFilter.trim();
    if (!next) return;
    if (platform === 'android' && !/^[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*$/.test(next)) {
      onNotify('包名格式不正确');
      return;
    }
    setAppDropdown(false);
    setSandboxPicker(false);
    setError('');
    setSelected(null);
    if (platform === 'android') {
      void load(`${ANDROID_APP_DATA_ROOT}/${next}`);
      return;
    }
    setSandboxBundle(next);
  };

  const exitSandbox = () => {
    setSandboxBundle(null);
    setSandboxPicker(false);
    setAppDropdown(false);
    setAppFilter('');
    setError('');
    setSelected(null);
  };

  const submitPath = () => {
    if (sandboxActive) {
      void load(normalizeSandboxPath(pathInput));
      return;
    }
    const next = pathInput.startsWith('/') ? pathInput : `/${pathInput}`;
    void load(next);
  };

  if (!device) {
    return <div className="explorer-empty">连接设备后可浏览文件</div>;
  }

  const androidAppActive =
    platform === 'android' && cwd.startsWith(`${ANDROID_APP_DATA_ROOT}/`);
  const appPickerActive = sandboxActive || androidAppActive;
  const appPickerTitle = platform === 'android' ? '应用目录' : '应用沙箱';
  const appPickerHint = platform === 'android' ? '外部数据' : '仅 debug 签名';
  const appPlaceholder =
    platform === 'android' ? '输入或选择应用包名' : '输入或选择 bundleName';
  const appEmptyHint = platform === 'android' ? '可直接输入应用包名' : '可直接输入 bundleName';
  const appTip =
    platform === 'android'
      ? '跳转到 /sdcard/Android/data/<包名>；非 root 无法访问 /data/data 私有目录。'
      : 'release 应用不可访问；debug 应用的缓存通常在 cache 目录。';

  return (
    <div className="explorer-inner">
      <div className="explorer-head">
        <div className="explorer-title">Device Explorer</div>
        <div className="explorer-tools">
          <button
            className={`icon-btn ${appPickerActive ? 'icon-active' : ''}`}
            onClick={() => void toggleSandboxPicker()}
            title={
              platform === 'android'
                ? '浏览应用数据目录（/sdcard/Android/data）'
                : '浏览应用沙箱（仅 debug 签名）'
            }
          >
            📦
          </button>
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
            <span>{appPickerTitle}</span>
            <span className="muted">{appPickerHint}</span>
          </div>
          <div className="sandbox-combo" ref={appComboRef}>
            <input
              className="input input-sm"
              placeholder={appPlaceholder}
              value={appFilter}
              onChange={(event) => {
                setAppFilter(event.target.value);
                setAppShowAll(false);
                setAppActive(0);
                setAppDropdown(true);
              }}
              onClick={() => {
                if (!appDropdown) openAppDropdown();
              }}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown') {
                  event.preventDefault();
                  if (!appDropdown) {
                    openAppDropdown();
                    return;
                  }
                  setAppActive((index) =>
                    filteredApps.length ? (index + 1) % filteredApps.length : 0
                  );
                } else if (event.key === 'ArrowUp') {
                  event.preventDefault();
                  if (!appDropdown) {
                    openAppDropdown();
                    return;
                  }
                  setAppActive((index) =>
                    filteredApps.length
                      ? (index - 1 + filteredApps.length) % filteredApps.length
                      : 0
                  );
                } else if (event.key === 'Enter') {
                  if (appDropdown) {
                    const candidate = filteredApps[appActive];
                    if (candidate && candidate !== appFilter.trim()) {
                      setAppFilter(candidate);
                      setAppDropdown(false);
                      return;
                    }
                  }
                  openSelectedApp();
                } else if (event.key === 'Escape') {
                  if (appDropdown) setAppDropdown(false);
                  else setSandboxPicker(false);
                }
              }}
              onBlur={(event) => {
                if (!appComboRef.current?.contains(event.relatedTarget as Node)) {
                  setAppDropdown(false);
                }
              }}
              role="combobox"
              aria-expanded={appDropdown}
              aria-controls="sandbox-app-list"
              aria-autocomplete="list"
              aria-activedescendant={
                appDropdown && filteredApps[appActive]
                  ? `sandbox-app-option-${appActive}`
                  : undefined
              }
              spellCheck={false}
              autoComplete="off"
              autoFocus
            />
            <button
              type="button"
              className="sandbox-combo-toggle"
              tabIndex={-1}
              aria-label="展开应用列表"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                if (appDropdown) setAppDropdown(false);
                else openAppDropdown();
              }}
            >
              ▾
            </button>
            {appDropdown && (
              <div className="sandbox-app-list" id="sandbox-app-list" role="listbox">
                {filteredApps.length ? (
                  filteredApps.map((name, index) => (
                    <button
                      key={name}
                      id={`sandbox-app-option-${index}`}
                      ref={(element) => {
                        appOptionRefs.current[index] = element;
                      }}
                      type="button"
                      role="option"
                      tabIndex={-1}
                      aria-selected={index === appActive}
                      className={`sandbox-app-option ${index === appActive ? 'active' : ''}`}
                      title={name}
                      onMouseDown={(event) => event.preventDefault()}
                      onMouseEnter={() => setAppActive(index)}
                      onClick={() => {
                        setAppFilter(name);
                        setAppDropdown(false);
                      }}
                    >
                      {name}
                    </button>
                  ))
                ) : (
                  <div className="sandbox-app-empty">
                    {loadingApps
                      ? '读取应用列表…'
                      : appList.length
                        ? `无匹配应用，${appEmptyHint}`
                        : `未读取到应用列表，${appEmptyHint}`}
                  </div>
                )}
              </div>
            )}
          </div>
          <div className="sandbox-panel-foot">
            <span className="muted">
              {loadingApps ? '读取应用列表…' : `${appList.length} 个已安装应用`}
            </span>
            <button
              className="btn btn-sm"
              onClick={openSelectedApp}
              disabled={!appFilter.trim()}
            >
              {platform === 'android' ? '打开目录' : '打开沙箱'}
            </button>
          </div>
          <div className="sandbox-tip">{appTip}</div>
        </div>
      )}

      {sandboxActive && sandboxBundle && (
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
          placeholder={sandboxActive ? '沙箱路径，如 cache 或 ./data/storage/el2/base' : ''}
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

      <div className="explorer-transfer">
        <button
          className="btn btn-sm transfer-btn"
          onClick={() => void doUpload()}
          disabled={Boolean(transfer)}
          title={`上传本地文件到 ${cwd}`}
        >
          <span className="transfer-arrow">⬆</span>
          <span>{transfer === 'upload' ? '正在上传…' : '上传到当前目录'}</span>
        </button>
        <button
          className="btn btn-sm transfer-btn"
          onClick={() => void doDownload()}
          disabled={!selectedEntry || Boolean(transfer)}
          title={selectedEntry ? `下载 ${selectedEntry.name} 到本地` : '先选择一个文件或文件夹'}
        >
          <span className="transfer-arrow">⬇</span>
          <span>{transfer === 'download' ? '正在下载…' : '下载选中项'}</span>
        </button>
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
