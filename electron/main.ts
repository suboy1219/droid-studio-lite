import { app, BrowserWindow, ipcMain, dialog, shell, clipboard } from 'electron';
import path from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { adbVersion, resolveAdb, setAdbPath } from './adb';
import { hdcVersion, listHdcApps, resolveHdc, setHdcPath } from './hdc';
import { listAllDevices, parseDeviceId, type DeviceInfo } from './deviceBackend';
import { LogcatSession, clearDeviceLogs } from './logcat';
import { installApplicationMenu } from './helpMenu';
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
let logcat: LogcatSession | null = null;
let deviceTimer: NodeJS.Timeout | null = null;
let lastDeviceKey = '';
let pollingDevices = false;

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

async function pollDevices() {
  if (pollingDevices) return;
  pollingDevices = true;
  try {
    const devices = await listAllDevices(userDataDir);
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
      return await listAllDevices(userDataDir);
    } catch {
      return [];
    }
  });

  ipcMain.handle('apps:list', async (_event, deviceId: string) => {
    const { platform, serial } = parseDeviceId(deviceId);
    if (platform !== 'harmony') return [];
    return listHdcApps(userDataDir, serial);
  });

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

  ipcMain.handle('fs:pull', async (_event, deviceId: string, remote: string, bundle?: string) => {
    const result = await dialog.showOpenDialog({
      title: '选择保存目录',
      properties: ['openDirectory', 'createDirectory']
    });
    if (result.canceled || !result.filePaths[0]) return { ok: false, canceled: true };
    const output = await pullRemote(userDataDir, deviceId, remote, result.filePaths[0], bundle);
    return { ok: true, output, localDir: result.filePaths[0] };
  });

  ipcMain.handle(
    'fs:push',
    async (_event, deviceId: string, remoteDir: string, bundle?: string) => {
      const result = await dialog.showOpenDialog({
        title: '选择要上传的文件',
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
      return { ok: true, output };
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
