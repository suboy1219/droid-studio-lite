import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import DeviceExplorer from './components/DeviceExplorer';
import LogcatPanel from './components/LogcatPanel';
import EditorPane from './components/EditorPane';
import InstallPackageDialog from './components/InstallPackageDialog';
import ConnectDeviceDialog from './components/ConnectDeviceDialog';
import type {
  AdbStatus,
  DeviceInfo,
  EditorTab,
  HdcStatus,
  LogEntry,
  LogcatState,
  RemoteEntry
} from './types';
import { redact } from './lib/redact';

const MAX_LINES = 30000;

const errText = (error: unknown) => {
  const message = error instanceof Error ? error.message : String(error ?? '未知错误');
  return message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '');
};

export default function App() {
  const [adb, setAdb] = useState<AdbStatus | null>(null);
  const [hdc, setHdc] = useState<HdcStatus | null>(null);
  const [devices, setDevices] = useState<DeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState('');
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const [logState, setLogState] = useState<LogcatState>('idle');
  const [logDetail, setLogDetail] = useState('');
  const [tabs, setTabs] = useState<EditorTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [explorerWidth, setExplorerWidth] = useState(330);
  const [logHeight, setLogHeight] = useState(300);
  const [explorerVisible, setExplorerVisible] = useState(true);
  const [logVisible, setLogVisible] = useState(true);
  const [jumpPath, setJumpPath] = useState<string | null>(null);
  const [installOpen, setInstallOpen] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);
  const [disconnectBusy, setDisconnectBusy] = useState(false);

  const toastTimer = useRef<number | null>(null);
  const activeTab = useMemo(
    () => tabs.find((tab) => tab.id === activeTabId) ?? null,
    [tabs, activeTabId]
  );
  const currentDevice = devices.find((device) => device.id === deviceId) ?? null;
  const logName = currentDevice?.platform === 'harmony' ? 'HiLog' : 'Logcat';

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 4500);
  }, []);

  const applyDevices = useCallback((list: DeviceInfo[], targetId?: string) => {
    setDevices(list);
    if (targetId) setDeviceId(targetId);
  }, []);

  useEffect(() => {
    let alive = true;
    window.api.adbStatus().then((status) => {
      if (alive) setAdb(status);
    });
    window.api.hdcStatus().then((status) => {
      if (alive) setHdc(status);
    });
    window.api.listDevices().then((list) => {
      if (alive) setDevices(list);
    });
    const offDevices = window.api.onDevices((list) => setDevices(list));
    const offBatch = window.api.onLogcatBatch((batch) => {
      setEntries((prev) => {
        if (!batch.length) return prev;
        const next = prev.concat(batch);
        return next.length > MAX_LINES ? next.slice(next.length - MAX_LINES) : next;
      });
    });
    const offStatus = window.api.onLogcatStatus((state, detail) => {
      setLogState(state as LogcatState);
      setLogDetail(detail ?? '');
    });
    return () => {
      alive = false;
      offDevices();
      offBatch();
      offStatus();
    };
  }, []);

  useEffect(() => {
    if (!devices.length) {
      if (deviceId) setDeviceId('');
      return;
    }
    const stillThere = devices.some((device) => device.id === deviceId);
    if (!stillThere) {
      const first = devices.find((device) => device.state === 'device') ?? devices[0];
      setDeviceId(first.id);
    }
  }, [devices, deviceId]);

  useEffect(() => {
    if (!deviceId) {
      setLogState('idle');
      setEntries([]);
      return;
    }
    setEntries([]);
    setLogDetail('');
    setLogState('running');
    window.api.startLogcat({ deviceId, buffers: ['main', 'system', 'crash'] }).catch((error) => {
      setLogState('error');
      setLogDetail(errText(error));
    });
  }, [deviceId]);

  const restartLogcat = useCallback(async () => {
    if (!deviceId) return;
    setEntries([]);
    try {
      await window.api.startLogcat({ deviceId, buffers: ['main', 'system', 'crash'] });
      setLogState('running');
    } catch (error) {
      notify(errText(error));
    }
  }, [deviceId, notify]);

  const stopLogcat = useCallback(async () => {
    await window.api.stopLogcat();
    setLogState('stopped');
  }, []);

  const clearLogcat = useCallback(async () => {
    setEntries([]);
    if (!deviceId) return;
    const result = await window.api.clearLogcat(deviceId);
    if (!result.ok) notify(result.detail || '清空设备日志失败');
  }, [deviceId, notify]);

  const exportLogs = useCallback(
    async (lines: LogEntry[]) => {
      const text = lines
        .map(
          (entry) =>
            `${entry.date} ${entry.time} ${String(entry.pid).padStart(5)} ${String(
              entry.tid
            ).padStart(5)} ${entry.level} ${entry.tag}: ${entry.message}`
        )
        .join('\n');
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const prefix = deviceId.startsWith('hdc:') ? 'hilog' : 'logcat';
      const result = await window.api.exportLog(text, `${prefix}-${stamp}.txt`);
      if (result.ok) notify(`已导出到 ${result.path}`);
    },
    [deviceId, notify]
  );

  const openRemoteFile = useCallback(
    async (entry: RemoteEntry, bundle?: string) => {
      if (entry.isDir || !deviceId) return;
      const existing = tabs.find(
        (tab) =>
          tab.kind === 'remote' &&
          tab.deviceId === deviceId &&
          tab.path === entry.path &&
          tab.bundle === bundle
      );
      if (existing) {
        setActiveTabId(existing.id);
        return;
      }
      try {
        const content = await window.api.fsReadText(deviceId, entry.path, bundle);
        const tab: EditorTab = {
          id: crypto.randomUUID(),
          kind: 'remote',
          path: entry.path,
          name: entry.name,
          content,
          dirty: false,
          deviceId,
          bundle
        };
        setTabs((prev) => [...prev, tab]);
        setActiveTabId(tab.id);
      } catch (error) {
        notify(errText(error));
      }
    },
    [tabs, deviceId, notify]
  );

  const recordLogs = useCallback((content: string) => {
    const now = new Date();
    const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
      now.getDate()
    ).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}-${String(
      now.getMinutes()
    ).padStart(2, '0')}-${String(now.getSeconds()).padStart(2, '0')}-${String(
      now.getMilliseconds()
    ).padStart(3, '0')}`;
    const tab: EditorTab = {
      id: crypto.randomUUID(),
      kind: 'snapshot',
      path: '',
      name: `${deviceId.startsWith('hdc:') ? 'hilog' : 'logcat'}-${stamp}.txt`,
      content,
      dirty: true
    };
    setTabs((prev) => [...prev, tab]);
    setActiveTabId(tab.id);
  }, [deviceId]);

  const openLocalFiles = useCallback(async () => {
    try {
      const result = await window.api.openLocalText();
      if (!result.ok || !result.files?.length) return;
      const incoming = result.files.map<EditorTab>((file) => ({
        id: crypto.randomUUID(),
        kind: 'local',
        path: file.path,
        name: file.name,
        content: file.content,
        dirty: false
      }));
      for (const tab of incoming) {
        const existing = tabs.find((item) => item.kind === 'local' && item.path === tab.path);
        if (existing) {
          setActiveTabId(existing.id);
          continue;
        }
        setTabs((prev) => [...prev, tab]);
        setActiveTabId(tab.id);
      }
    } catch (error) {
      notify(errText(error));
    }
  }, [tabs, notify]);

  const updateContent = useCallback((id: string, content: string) => {
    setTabs((prev) =>
      prev.map((tab) => (tab.id === id ? { ...tab, content, dirty: true } : tab))
    );
  }, []);

  const saveTab = useCallback(
    async (tab: EditorTab | null) => {
      if (!tab) return;
      try {
        if (tab.kind === 'snapshot') {
          const result = await window.api.saveLocalTextAs(tab.content, tab.name);
          if (!result.ok || !result.path) return;
          const path = result.path;
          setTabs((prev) =>
            prev.map((item) =>
              item.id === tab.id
                ? {
                    ...item,
                    kind: 'local',
                    path,
                    name: path.split(/[\\/]/).pop() ?? tab.name,
                    dirty: item.content !== tab.content
                  }
                : item
            )
          );
          notify(`已保存 ${path}`);
          return;
        } else if (tab.kind === 'remote' && tab.deviceId) {
          await window.api.fsWriteText(tab.deviceId, tab.path, tab.content, tab.bundle);
        } else {
          await window.api.saveLocalText(tab.path, tab.content);
        }
        setTabs((prev) => prev.map((item) => (item.id === tab.id ? { ...item, dirty: false } : item)));
        notify(`已保存 ${tab.name}`);
      } catch (error) {
        notify(`保存失败：${errText(error)}`);
      }
    },
    [notify]
  );

  const saveActive = useCallback(() => {
    void saveTab(activeTab);
  }, [activeTab, saveTab]);

  const saveAs = useCallback(async () => {
    if (!activeTab) return;
    const result = await window.api.saveLocalTextAs(activeTab.content, activeTab.name);
    if (result.ok && result.path) {
      const fileName = result.path.split(/[\\/]/).pop() ?? activeTab.name;
      setTabs((prev) =>
        prev.map((item) =>
          item.id === activeTab.id
            ? { ...item, kind: 'local', path: result.path!, name: fileName, dirty: false }
            : item
        )
      );
      notify(`已另存为 ${result.path}`);
    }
  }, [activeTab, notify]);

  const closeTab = useCallback(
    (id: string) => {
      const tab = tabs.find((item) => item.id === id);
      if (tab?.dirty && !window.confirm(`「${tab.name}」有未保存的修改，仍要关闭吗？`)) return;
      setTabs((prev) => prev.filter((item) => item.id !== id));
      if (activeTabId === id) {
        const rest = tabs.filter((item) => item.id !== id);
        setActiveTabId(rest.length ? rest[rest.length - 1].id : null);
      }
    },
    [tabs, activeTabId]
  );

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.key.toLowerCase() === 's') {
        event.preventDefault();
        if (event.shiftKey) void saveAs();
        else saveActive();
      }
      if (mod && event.key.toLowerCase() === 'w' && activeTabId) {
        event.preventDefault();
        closeTab(activeTabId);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [saveActive, saveAs, closeTab, activeTabId]);

  const chooseAdb = useCallback(async () => {
    try {
      const result = await window.api.pickAdbFile();
      if (result) {
        setAdb(result);
        notify(result.ok ? `adb 已切换：${result.version}` : '该路径下无法运行 adb');
      }
    } catch (error) {
      notify(errText(error));
    }
  }, [notify]);

  const chooseHdc = useCallback(async () => {
    try {
      const result = await window.api.pickHdcFile();
      if (result) {
        setHdc(result);
        notify(result.ok ? `hdc 已切换：${result.version}` : '该路径下无法运行 hdc');
      }
    } catch (error) {
      notify(errText(error));
    }
  }, [notify]);

  const disconnectCurrent = useCallback(async () => {
    if (!currentDevice || disconnectBusy) return;
    if (!currentDevice.serial.includes(':')) {
      const confirmed = window.confirm(
        `断开「${redact(currentDevice.model || currentDevice.serial)}」？\n\n` +
          'USB 连接无法由软件物理断开。断开后本应用会停止访问该设备并关闭日志；' +
          '点击工具栏“连接”可恢复。'
      );
      if (!confirmed) return;
    }

    setDisconnectBusy(true);
    try {
      const result = await window.api.disconnectDevice(currentDevice.id);
      applyDevices(result.devices);
      notify(result.detail || (result.ok ? '已断开设备' : '断开失败'));
    } catch (error) {
      notify(`断开失败：${errText(error)}`);
    } finally {
      setDisconnectBusy(false);
    }
  }, [currentDevice, disconnectBusy, applyDevices, notify]);

  const startDrag = (
    kind: 'explorer' | 'log',
    event: ReactMouseEvent,
    container: HTMLElement | null
  ) => {
    event.preventDefault();
    const startX = event.clientX;
    const startY = event.clientY;
    const baseWidth = explorerWidth;
    const baseHeight = logHeight;
    const onMove = (moveEvent: MouseEvent) => {
      if (kind === 'explorer') {
        const next = Math.min(560, Math.max(220, baseWidth + (moveEvent.clientX - startX)));
        setExplorerWidth(next);
      } else {
        const limit = container ? container.clientHeight - 180 : 600;
        const next = Math.min(limit, Math.max(140, baseHeight - (moveEvent.clientY - startY)));
        setLogHeight(next);
      }
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
    };
    document.body.style.cursor = kind === 'explorer' ? 'col-resize' : 'row-resize';
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  return (
    <div className="app">
      <header className="toolbar">
        <div className="brand">
          <span className="brand-mark">DS</span>
          <span className="brand-name">Droid Studio Lite</span>
        </div>

        <div className="toolbar-group">
          <label className="field-label" htmlFor="device-select">
            设备
          </label>
          <select
            id="device-select"
            className="select"
            value={deviceId}
            onChange={(event) => setDeviceId(event.target.value)}
          >
            {!devices.length && <option value="">未检测到设备</option>}
            {devices.map((device) => (
              <option key={device.id} value={device.id}>
                {device.platform === 'harmony' ? '鸿蒙' : 'Android'} ·{' '}
                {device.model && device.model !== device.serial
                  ? `${redact(device.model)} · `
                  : ''}
                {redact(device.serial)}
                {device.state !== 'device' ? ` (${device.state})` : ''}
              </option>
            ))}
          </select>
          {currentDevice && (
            <span className={`platform-badge ${currentDevice.platform}`}>
              {currentDevice.platform === 'harmony' ? 'HarmonyOS' : 'Android'}
            </span>
          )}
          <span
            className={`dot ${currentDevice?.state === 'device' ? 'dot-ok' : 'dot-bad'}`}
            title={currentDevice?.state ?? 'disconnected'}
          />
          <button
            className="btn btn-sm"
            onClick={() => setConnectOpen(true)}
            title="连接无线设备，或恢复已断开的设备"
          >
            连接
          </button>
          <button
            className="btn btn-sm"
            onClick={() => void disconnectCurrent()}
            disabled={!currentDevice || disconnectBusy}
            title="断开当前设备"
          >
            {disconnectBusy ? '断开中…' : '断开'}
          </button>
        </div>

        <div className="toolbar-group">
          <button className="btn" onClick={openLocalFiles} title="打开本地文件 (Ctrl+O)">
            打开文件
          </button>
          <button className="btn" onClick={saveActive} disabled={!activeTab} title="保存 (Ctrl+S)">
            保存
          </button>
          <button className="btn" onClick={() => void saveAs()} disabled={!activeTab}>
            另存为
          </button>
        </div>

        <div className="toolbar-spacer" />

        <div className="toolbar-group">
          <button
            className="btn"
            onClick={() => setInstallOpen(true)}
            disabled={!currentDevice}
            title="从本地文件或 URL 安装 APK / HAP 到当前设备"
          >
            安装
          </button>
          <button
            className={`btn ${explorerVisible ? 'btn-active' : ''}`}
            onClick={() => setExplorerVisible((value) => !value)}
          >
            资源管理器
          </button>
          <button
            className={`btn ${logVisible ? 'btn-active' : ''}`}
            onClick={() => setLogVisible((value) => !value)}
          >
            {logName}
          </button>
          <button className="btn" onClick={chooseAdb} title={adb?.adbPath ?? '未找到 adb'}>
            adb 设置
          </button>
          <button className="btn" onClick={chooseHdc} title={hdc?.hdcPath ?? '未找到 hdc'}>
            hdc 设置
          </button>
        </div>
      </header>

      <div className="workspace">
        {explorerVisible && (
          <>
            <aside className="explorer" style={{ width: explorerWidth }}>
              <DeviceExplorer
                key={currentDevice?.id ?? 'none'}
                device={currentDevice ?? null}
                jumpPath={jumpPath}
                onOpenFile={openRemoteFile}
                onNotify={notify}
              />
            </aside>
            <div
              className="resizer resizer-v"
              onMouseDown={(event) => startDrag('explorer', event, null)}
            />
          </>
        )}

        <main className="center">
          <EditorPane
            tabs={tabs}
            activeTabId={activeTabId}
            onSelect={setActiveTabId}
            onClose={closeTab}
            onChange={updateContent}
            onSave={() => void saveActive()}
          />

          {logVisible && (
            <>
              <div
                className="resizer resizer-h"
                onMouseDown={(event) => startDrag('log', event, event.currentTarget.parentElement)}
              />
              <section className="logcat-wrap" style={{ height: logHeight }}>
                <LogcatPanel
                  entries={entries}
                  state={logState}
                  detail={logDetail}
                  deviceId={deviceId}
                  logName={logName}
                  onClear={clearLogcat}
                  onExport={exportLogs}
                  onRecord={recordLogs}
                  onRestart={restartLogcat}
                  onStop={stopLogcat}
                />
              </section>
            </>
          )}
        </main>
      </div>

      <footer className="statusbar">
        <span>
          {adb?.ok ? `adb ${adb.version ?? ''}` : 'adb 未就绪'} ·{' '}
          {hdc?.ok ? `hdc ${hdc.version ?? ''}` : 'hdc 未就绪'}
        </span>
        <span className="sep">|</span>
        <span>
          {currentDevice
            ? `${currentDevice.platform === 'harmony' ? '鸿蒙' : 'Android'} · ${redact(
                currentDevice.model ?? ''
              )} ${redact(currentDevice.serial)}`
            : '无设备'}
        </span>
        <span className="sep">|</span>
        <span>
          {logName} {logState}
          {entries.length ? ` · ${entries.length.toLocaleString()} 行` : ''}
        </span>
        <span className="statusbar-spacer" />
        <span className="muted">{activeTab ? activeTab.path : '未打开文件'}</span>
      </footer>

      {toast && <div className="toast">{toast}</div>}

      {installOpen && (
        <InstallPackageDialog
          device={currentDevice ?? null}
          onClose={() => setInstallOpen(false)}
          onNotify={notify}
        />
      )}

      {connectOpen && (
        <ConnectDeviceDialog
          onClose={() => setConnectOpen(false)}
          onDevices={applyDevices}
          onNotify={notify}
        />
      )}
    </div>
  );
}
