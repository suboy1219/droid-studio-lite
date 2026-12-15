import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  shell,
  Tray
} from 'electron';
import path from 'node:path';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import trayIcon16 from './assets/tray-16.png';
import trayIcon32 from './assets/tray-32.png';
import { adbExec, adbVersion, listAdbApps, resolveAdb, setAdbPath } from './adb';
import { hdcExec, hdcVersion, listHdcApps, resolveHdc, setHdcPath } from './hdc';
import {
  listAllDevices,
  makeDeviceId,
  parseDeviceId,
  type DeviceInfo
} from './deviceBackend';
import {
  connectWirelessDevice,
  disconnectWirelessDevice,
  type WirelessConnectRequest
} from './deviceConnection';
import { LogcatSession, clearDeviceLogs } from './logcat';
import { installApplicationMenu } from './helpMenu';
import {
  installLocalPackage,
  installPackage,
  type InstallProgress
} from './packageInstall';
import {
  listDir,
  pullRemote,
  pushLocal,
  readRemoteText,
  removeRemote,
  makeDir,
  writeRemoteText
} from './deviceFs';

const userDataDir = app.getPath('userData');
let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let logcat: LogcatSession | null = null;
let deviceTimer: NodeJS.Timeout | null = null;
let lastDeviceKey = '';
let pollingDevices = false;
let packageInstallInFlight = false;
let deviceActionInFlight = false;
const pausedDevices = new Map<string, DeviceInfo>();

if (process.platform === 'win32') {
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
}

function broadcastDevices(devices: DeviceInfo[]) {
  const key = devices
    .map((d) => `${d.id}:${d.state}:${d.model ?? ''}`)
    .join('|');
  if (key === lastDeviceKey) return;
  lastDeviceKey = key;
  mainWindow?.webContents.send('devices:changed', devices);
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function ensureTray(): Tray {
  if (tray && !tray.isDestroyed()) return tray;

  const icon = nativeImage.createEmpty();
  icon.addRepresentation({ scaleFactor: 1, dataURL: trayIcon16 });
  icon.addRepresentation({ scaleFactor: 2, dataURL: trayIcon32 });

  tray = new Tray(icon);
  tray.setToolTip('Droid Studio Lite');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '显示主窗口', click: () => showMainWindow() },
      { type: 'separator' },
      { label: '退出 Droid Studio Lite', click: () => app.quit() }
    ])
  );
  tray.on('click', () => showMainWindow());
  tray.on('double-click', () => showMainWindow());
  return tray;
}

function hideToTray() {
  if (!mainWindow) return;
  try {
    ensureTray();
    mainWindow.hide();
  } catch (error) {
    console.error('无法创建系统托盘图标', error);
    mainWindow.show();
  }
}

async function listVisibleDevices(): Promise<DeviceInfo[]> {
  const all = await listAllDevices(userDataDir);
  for (const device of all) {
    if (pausedDevices.has(device.id)) {
      pausedDevices.set(device.id, device);
    }
  }
  return all.filter((device) => !pausedDevices.has(device.id));
}

async function publishVisibleDevices(): Promise<DeviceInfo[]> {
  const devices = await listVisibleDevices();
  broadcastDevices(devices);
  return devices;
}

async function pollDevices() {
  if (pollingDevices) return;
  pollingDevices = true;
  try {
    const devices = await listVisibleDevices();
    broadcastDevices(devices);
  } catch {
    broadcastDevices([]);
  } finally {
    pollingDevices = false;
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1080,
    minHeight: 640,
    backgroundColor: '#1e1f22',
    title: 'Droid Studio Lite',
    autoHideMenuBar: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.on('minimize', () => hideToTray());

  if (!deviceTimer) {
    deviceTimer = setInterval(() => void pollDevices(), 2500);
  }

  if (process.env.DSL_CAPTURE) {
    const target = process.env.DSL_CAPTURE;
    mainWindow.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        try {
          if (mainWindow && !mainWindow.isDestroyed()) {
            const image = await mainWindow.webContents.capturePage();
            await writeFile(target, image.toPNG());
          }
        } finally {
          app.quit();
        }
      }, 5000);
    });
  }
}

function registerIpc() {
  ipcMain.handle('adb:status', async () => {
    const binPath = resolveAdb(userDataDir);
    const version = await adbVersion(userDataDir);
    return { adbPath: binPath, version, ok: Boolean(binPath) };
  });

  ipcMain.handle('adb:setPath', async (_event, adbPath: string) => {
    setAdbPath(userDataDir, adbPath);
    const version = await adbVersion(userDataDir);
    lastDeviceKey = '';
    await pollDevices();
    return { adbPath, version, ok: Boolean(version) };
  });

  ipcMain.handle('adb:pick', async () => {
    const result = await dialog.showOpenDialog({
      title: '选择 adb 可执行文件',
      properties: ['openFile'],
      filters: [{ name: 'adb', extensions: process.platform === 'win32' ? ['exe'] : ['*'] }]
    });
    if (result.canceled || !result.filePaths[0]) return null;
    setAdbPath(userDataDir, result.filePaths[0]);
    const version = await adbVersion(userDataDir);
    lastDeviceKey = '';
    await pollDevices();
    return { adbPath: result.filePaths[0], version, ok: Boolean(version) };
  });

  ipcMain.handle('hdc:status', async () => {
    const binPath = resolveHdc(userDataDir);
    const version = await hdcVersion(userDataDir);
    return { hdcPath: binPath, version, ok: Boolean(binPath) };
  });

  ipcMain.handle('hdc:setPath', async (_event, hdcPath: string) => {
    setHdcPath(userDataDir, hdcPath);
    const version = await hdcVersion(userDataDir);
    lastDeviceKey = '';
    await pollDevices();
    return { hdcPath, version, ok: Boolean(version) };
  });

  ipcMain.handle('hdc:pick', async () => {
    const result = await dialog.showOpenDialog({
      title: '选择 hdc 可执行文件',
      properties: ['openFile'],
      filters: [{ name: 'hdc', extensions: process.platform === 'win32' ? ['exe'] : ['*'] }]
    });
    if (result.canceled || !result.filePaths[0]) return null;
    setHdcPath(userDataDir, result.filePaths[0]);
    const version = await hdcVersion(userDataDir);
    lastDeviceKey = '';
    await pollDevices();
    return { hdcPath: result.filePaths[0], version, ok: Boolean(version) };
  });

  ipcMain.handle('devices:list', async () => {
    try {
      return await listVisibleDevices();
    } catch {
      return [];
    }
  });

  ipcMain.handle('devices:disconnected', async () => [...pausedDevices.values()]);

  ipcMain.handle(
    'devices:connect',
    async (_event, request: Partial<WirelessConnectRequest>) => {
      if (deviceActionInFlight) throw new Error('正在处理设备操作，请稍候。');
      if (
        !request ||
        (request.platform !== 'android' && request.platform !== 'harmony') ||
        typeof request.address !== 'string' ||
        !request.address.trim()
      ) {
        throw new Error('连接参数不完整');
      }

      deviceActionInFlight = true;
      try {
        const result = await connectWirelessDevice(userDataDir, {
          platform: request.platform,
          address: request.address,
          pairAddress:
            typeof request.pairAddress === 'string' ? request.pairAddress : undefined,
          pairCode: typeof request.pairCode === 'string' ? request.pairCode : undefined
        });
        if (!result.ok) {
          return {
            ok: false,
            detail: result.detail || '连接失败',
            devices: await publishVisibleDevices().catch(() => [])
          };
        }

        const deviceId = makeDeviceId(request.platform, result.serial);
        pausedDevices.delete(deviceId);
        await new Promise((resolve) => setTimeout(resolve, 600));
        const devices = await publishVisibleDevices().catch(() => []);
        return {
          ok: true,
          detail: result.detail || '连接成功',
          devices,
          deviceId
        };
      } finally {
        deviceActionInFlight = false;
      }
    }
  );

  ipcMain.handle('devices:disconnect', async (_event, deviceId: string) => {
    if (deviceActionInFlight) throw new Error('正在处理设备操作，请稍候。');
    if (typeof deviceId !== 'string' || !deviceId) throw new Error('请选择设备');
    const { platform, serial } = parseDeviceId(deviceId);

    deviceActionInFlight = true;
    try {
      const known = (await listAllDevices(userDataDir).catch(() => [])).find(
        (device) => device.id === deviceId
      );
      const info: DeviceInfo = known ?? {
        id: deviceId,
        serial,
        platform,
        state: 'device'
      };
      const wireless = serial.includes(':');

      if (wireless) {
        const result = await disconnectWirelessDevice(userDataDir, platform, serial);
        if (!result.ok) {
          return {
            ok: false,
            detail: result.detail || '断开失败',
            devices: await publishVisibleDevices().catch(() => [])
          };
        }
      }

      logcat?.stop();
      pausedDevices.set(deviceId, info);
      const devices = await publishVisibleDevices().catch(() => []);
      return {
        ok: true,
        detail: wireless
          ? `已断开 ${serial}`
          : '已停止访问该 USB 设备（USB 连接仍在，点击“连接”可恢复）',
        devices
      };
    } finally {
      deviceActionInFlight = false;
    }
  });

  ipcMain.handle('devices:resume', async (_event, deviceId: string) => {
    if (deviceActionInFlight) throw new Error('正在处理设备操作，请稍候。');
    if (typeof deviceId !== 'string' || !deviceId) throw new Error('请选择设备');
    const info = pausedDevices.get(deviceId);
    if (!info) throw new Error('该设备不在已断开列表中');

    deviceActionInFlight = true;
    try {
      if (info.serial.includes(':')) {
        const result = await connectWirelessDevice(userDataDir, {
          platform: info.platform,
          address: info.serial
        });
        if (!result.ok) {
          return {
            ok: false,
            detail: result.detail || '重新连接失败',
            devices: await publishVisibleDevices().catch(() => [])
          };
        }
      }

      pausedDevices.delete(deviceId);
      await new Promise((resolve) => setTimeout(resolve, 500));
      const devices = await publishVisibleDevices().catch(() => []);
      if (!devices.some((device) => device.id === deviceId)) {
        return {
          ok: false,
          detail: '设备未在线，请检查 USB 或无线连接',
          devices
        };
      }
      return {
        ok: true,
        detail: '已重新连接设备',
        devices,
        deviceId
      };
    } finally {
      deviceActionInFlight = false;
    }
  });

  ipcMain.handle('apps:list', async (_event, deviceId: string) => {
    const { platform, serial } = parseDeviceId(deviceId);
    return platform === 'harmony'
      ? listHdcApps(userDataDir, serial)
      : listAdbApps(userDataDir, serial);
  });

  ipcMain.handle('packages:pick', async (_event, platform: 'android' | 'harmony') => {
    const kind = platform === 'harmony' ? 'hap' : platform === 'android' ? 'apk' : null;
    if (!kind) throw new Error('请先选择设备');

    const result = await dialog.showOpenDialog({
      title: `选择本地 .${kind} 安装包`,
      buttonLabel: '选择',
      properties: ['openFile'],
      filters: [
        {
          name: kind === 'hap' ? 'HarmonyOS 安装包 (*.hap)' : 'Android 安装包 (*.apk)',
          extensions: [kind]
        },
        { name: '所有文件', extensions: ['*'] }
      ]
    });
    if (result.canceled || !result.filePaths[0]) return null;

    const filePath = result.filePaths[0];
    let info;
    try {
      info = await stat(filePath);
    } catch {
      throw new Error('无法读取所选安装包');
    }
    if (!info.isFile()) throw new Error('所选路径不是安装包文件');
    return { path: filePath, name: path.basename(filePath), bytes: info.size };
  });

  ipcMain.handle(
    'packages:install',
    async (
      event,
      request: {
        deviceId?: string;
        url?: string;
        filePath?: string;
        username?: string;
        password?: string;
      }
    ) => {
      if (packageInstallInFlight) throw new Error('已有安装任务正在进行，请稍候。');
      if (typeof request?.deviceId !== 'string' || !request.deviceId) {
        throw new Error('请先选择设备');
      }
      const filePath = typeof request.filePath === 'string' ? request.filePath.trim() : '';
      const url = typeof request.url === 'string' ? request.url.trim() : '';
      if (!filePath && !url) throw new Error('请选择本地安装包或填写安装包下载地址');
      if (filePath && url) throw new Error('请只选择一种安装方式');

      const { platform, serial } = parseDeviceId(request.deviceId);
      packageInstallInFlight = true;
      try {
        const onProgress = (progress: InstallProgress) => {
          try {
            if (!event.sender.isDestroyed()) {
              event.sender.send('packages:installProgress', progress);
            }
          } catch {}
        };
        const runCommand = (args: string[], timeoutMs: number) =>
          platform === 'harmony'
            ? hdcExec(userDataDir, args, serial, timeoutMs)
            : adbExec(userDataDir, args, serial, timeoutMs);

        if (filePath) {
          return await installLocalPackage({
            platform,
            filePath,
            onProgress,
            runCommand
          });
        }

        return await installPackage({
          platform,
          url,
          username: typeof request.username === 'string' ? request.username : undefined,
          password: typeof request.password === 'string' ? request.password : undefined,
          tempDir: path.join(app.getPath('temp'), 'droid-studio-lite'),
          onProgress,
          runCommand
        });
      } finally {
        packageInstallInFlight = false;
      }
    }
  );

  ipcMain.handle('logcat:start', async (_event, options: { deviceId: string; buffers: string[] }) => {
    const { platform, serial } = parseDeviceId(options.deviceId);
    if (!logcat) {
      logcat = new LogcatSession(
        userDataDir,
        (batch) => {
          if (!mainWindow || mainWindow.isDestroyed()) return;
          mainWindow.webContents.send('logcat:batch', batch);
        },
        (state, detail) => {
          if (!mainWindow || mainWindow.isDestroyed()) return;
          mainWindow.webContents.send('logcat:status', state, detail);
        }
      );
    }
    logcat.stop();
    logcat.start({ platform, serial, buffers: options.buffers });
    return { ok: true };
  });

  ipcMain.handle('logcat:stop', async () => {
    logcat?.stop();
    return { ok: true };
  });

  ipcMain.handle('logcat:clear', async (_event, deviceId: string) =>
    clearDeviceLogs(userDataDir, deviceId)
  );

  ipcMain.handle('fs:list', async (_event, deviceId: string, dir: string, bundle?: string) =>
    listDir(userDataDir, deviceId, dir, bundle)
  );

  ipcMain.handle(
    'fs:readText',
    async (_event, deviceId: string, target: string, bundle?: string) =>
      readRemoteText(userDataDir, deviceId, target, bundle)
  );

  ipcMain.handle(
    'fs:writeText',
    async (_event, deviceId: string, target: string, content: string, bundle?: string) => {
      await writeRemoteText(userDataDir, deviceId, target, content, bundle);
      return { ok: true };
    }
  );

  ipcMain.handle(
    'fs:delete',
    async (_event, deviceId: string, paths: string[], bundle?: string) => {
      await removeRemote(userDataDir, deviceId, paths, bundle);
      return { ok: true };
    }
  );

  ipcMain.handle('fs:mkdir', async (_event, deviceId: string, dir: string, bundle?: string) => {
    await makeDir(userDataDir, deviceId, dir, bundle);
    return { ok: true };
  });

  ipcMain.handle(
    'fs:pull',
    async (
      _event,
      deviceId: string,
      remote: string,
      bundle?: string,
      isDir = false
    ) => {
      const baseName = path.basename(remote.replace(/\/+$/, '')) || 'download';
      const suggestedName = baseName.replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_') || 'download';

      if (isDir) {
        const result = await dialog.showOpenDialog({
          title: '选择保存目录',
          buttonLabel: '下载到此目录',
          properties: ['openDirectory', 'createDirectory']
        });
        if (result.canceled || !result.filePaths[0]) return { ok: false, canceled: true };
        const localDir = result.filePaths[0];
        const output = await pullRemote(userDataDir, deviceId, remote, localDir, bundle);
        return {
          ok: true,
          output,
          localPath: path.join(localDir, suggestedName)
        };
      }

      const result = await dialog.showSaveDialog({
        title: '下载到本地',
        buttonLabel: '下载',
        defaultPath: path.join(app.getPath('downloads'), suggestedName)
      });
      if (result.canceled || !result.filePath) return { ok: false, canceled: true };
      const output = await pullRemote(userDataDir, deviceId, remote, result.filePath, bundle);
      return { ok: true, output, localPath: result.filePath };
    }
  );

  ipcMain.handle(
    'fs:push',
    async (_event, deviceId: string, remoteDir: string, bundle?: string) => {
      const result = await dialog.showOpenDialog({
        title: '选择要上传到当前目录的文件',
        buttonLabel: '上传',
        properties: ['openFile', 'multiSelections']
      });
      if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true };

      const output = await pushLocal(
        userDataDir,
        deviceId,
        result.filePaths,
        remoteDir,
        bundle
      );
      return {
        ok: true,
        output,
        files: result.filePaths.map((file) => path.basename(file))
      };
    }
  );

  ipcMain.handle('local:open', async () => {
    const result = await dialog.showOpenDialog({
      title: '打开文件',
      properties: ['openFile', 'multiSelections']
    });
    if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true };
    const files = [];
    for (const filePath of result.filePaths) {
      const stat = await readFile(filePath).catch(() => null);
      if (!stat) continue;
      if (stat.includes(0)) continue;
      if (stat.byteLength > 8 * 1024 * 1024) continue;
      files.push({ path: filePath, name: path.basename(filePath), content: stat.toString('utf8') });
    }
    return { ok: true, files };
  });

  ipcMain.handle('local:read', async (_event, filePath: string) => {
    const buffer = readFileSync(filePath);
    if (buffer.byteLength > 8 * 1024 * 1024) throw new Error('文件超过 8 MB');
    if (buffer.includes(0)) throw new Error('二进制文件不可编辑');
    return buffer.toString('utf8');
  });

  ipcMain.handle('local:save', async (_event, filePath: string, content: string) => {
    await writeFile(filePath, content, 'utf8');
    return { ok: true };
  });

  ipcMain.handle('local:saveAs', async (_event, content: string, suggested: string) => {
    const result = await dialog.showSaveDialog({ defaultPath: suggested });
    if (result.canceled || !result.filePath) return { ok: false, canceled: true };
    await writeFile(result.filePath, content, 'utf8');
    return { ok: true, path: result.filePath };
  });

  ipcMain.handle('local:reveal', async (_event, filePath: string) => {
    shell.showItemInFolder(filePath);
    return { ok: true };
  });

  ipcMain.handle('log:export', async (_event, content: string, suggested: string) => {
    const result = await dialog.showSaveDialog({ defaultPath: suggested });
    if (result.canceled || !result.filePath) return { ok: false, canceled: true };
    await writeFile(result.filePath, content, 'utf8');
    return { ok: true, path: result.filePath };
  });

  ipcMain.handle('clipboard:write', async (_event, text: string) => {
    clipboard.writeText(text);
    return { ok: true };
  });
}

app.whenReady().then(() => {
  installApplicationMenu();
  registerIpc();
  createWindow();
  void pollDevices();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
    else showMainWindow();
  });
});

app.on('window-all-closed', () => {
  logcat?.stop();
  if (deviceTimer) {
    clearInterval(deviceTimer);
    deviceTimer = null;
  }
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  tray?.destroy();
  tray = null;
});
