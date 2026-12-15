import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { transform } from 'esbuild';

const source = await readFile(new URL('../electron/packageInstall.ts', import.meta.url), 'utf8');
const { code } = await transform(source, {
  loader: 'ts',
  format: 'esm',
  target: 'node20'
});
const {
  displayPackageName,
  filenameFromDisposition,
  inferPackageKind,
  installLocalPackage,
  installPackage,
  parseInstallOutput,
  resolveDownloadUrl
} = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);

const root = await mkdtemp(path.join(tmpdir(), 'dsl-install-test-'));
const packageBytes = Buffer.concat([
  Buffer.from([0x50, 0x4b, 0x03, 0x04]),
  Buffer.from('fake package payload for the installer test')
]);
const expectedAuth = `Basic ${Buffer.from('alice:secret').toString('base64')}`;
const requests = [];

const server = createServer((request, response) => {
  requests.push({
    url: request.url,
    authorization: request.headers.authorization,
    userAgent: request.headers['user-agent']
  });

  if (request.url === '/secure/app.hap') {
    if (request.headers.authorization !== expectedAuth) {
      response.writeHead(401);
      response.end('auth required');
      return;
    }
    response.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': 'attachment; filename="demo app.hap"',
      'Content-Length': packageBytes.length
    });
    response.end(packageBytes);
    return;
  }

  if (request.url === '/login') {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end('<html><body>sign in</body></html>');
    return;
  }

  if (request.url === '/wrong.apk') {
    response.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': 'attachment; filename="wrong.apk"',
      'Content-Length': packageBytes.length
    });
    response.end(packageBytes);
    return;
  }

  response.writeHead(404);
  response.end('not found');
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
assert.ok(address && typeof address === 'object');
const baseUrl = `http://127.0.0.1:${address.port}`;

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(root, { recursive: true, force: true });
});

test('normalizes download URLs and builds Basic authorization', () => {
  const explicit = resolveDownloadUrl('https://example.com/app.hap?token=1', ' alice ', 'secret');
  assert.equal(explicit.url, 'https://example.com/app.hap?token=1');
  assert.equal(explicit.authorization, expectedAuth);

  const embedded = resolveDownloadUrl('https://bob:p%40ss@example.com/app.apk');
  assert.equal(embedded.url, 'https://example.com/app.apk');
  assert.equal(
    embedded.authorization,
    `Basic ${Buffer.from('bob:p@ss').toString('base64')}`
  );

  const gamehubUrl =
    'https://gamehub.9917.com/CSG/CSG/trunk_android/2026-12-09/86/pack.apk';
  assert.equal(resolveDownloadUrl(gamehubUrl).url, gamehubUrl);

  assert.throws(() => resolveDownloadUrl('ftp://example.com/app.apk'), /http\/https/);
  assert.throws(() => resolveDownloadUrl('D:\\builds\\pack.apk'), /本地文件路径/);
  assert.throws(() => resolveDownloadUrl('not a url'), /格式不正确/);
  assert.throws(() => resolveDownloadUrl('https://example.com/app.apk', '', 'secret'), /用户名/);
});

test('detects package kind from URL, disposition, query and content type', () => {
  assert.equal(inferPackageKind(new URL('https://example.com/app.hap?token=1')), 'hap');
  assert.equal(
    inferPackageKind(new URL('https://example.com/download?filename=app.apk')),
    'apk'
  );
  assert.equal(
    inferPackageKind(
      new URL('https://example.com/artifact'),
      'attachment; filename="demo.HAP"'
    ),
    'hap'
  );
  assert.equal(
    inferPackageKind(
      new URL('https://example.com/artifact'),
      null,
      'application/vnd.android.package-archive'
    ),
    'apk'
  );
  assert.equal(inferPackageKind(new URL('https://example.com/artifact')), null);
});

test('parses disposition filenames and normalizes the display name', () => {
  assert.equal(
    filenameFromDisposition("attachment; filename*=UTF-8''%E5%BA%94%E7%94%A8.hap"),
    '应用.hap'
  );
  assert.equal(
    displayPackageName(
      new URL('https://example.com/builds/app'),
      'attachment; filename="my:app"',
      'hap'
    ),
    'my_app.hap'
  );
  assert.equal(
    displayPackageName(new URL('https://example.com/builds/app'), null, 'apk'),
    'app.apk'
  );
});

test('recognizes successful and failed adb/hdc installs', () => {
  assert.equal(
    parseInstallOutput('android', 0, 'Performing Streamed Install\nSuccess', '').ok,
    true
  );
  assert.match(
    parseInstallOutput(
      'android',
      1,
      'Failure [INSTALL_FAILED_VERSION_DOWNGRADE]',
      ''
    ).message,
    /更高版本/
  );
  assert.equal(
    parseInstallOutput('harmony', 0, 'install bundle successfully.', '').ok,
    true
  );
  assert.equal(parseInstallOutput('harmony', 1, '[Fail] install failed', '').ok, false);
});

test('downloads with credentials, installs, and removes the temporary package', async () => {
  const progress = [];
  let installedPath = '';
  let packageWasValid = false;

  const result = await installPackage({
    platform: 'harmony',
    url: `${baseUrl}/secure/app.hap`,
    username: 'alice',
    password: 'secret',
    tempDir: path.join(root, 'downloads'),
    onProgress: (item) => progress.push(item),
    runCommand: async (args) => {
      installedPath = args[2];
      const content = await readFile(installedPath);
      packageWasValid = content.equals(packageBytes);
      return { stdout: 'install bundle successfully.', stderr: '', code: 0 };
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.kind, 'hap');
  assert.equal(result.fileName, 'demo app.hap');
  assert.equal(result.bytes, packageBytes.length);
  assert.equal(packageWasValid, true);
  assert.equal(existsSync(installedPath), false);
  assert.ok(progress.some((item) => item.phase === 'downloading'));
  assert.ok(progress.some((item) => item.phase === 'installing'));
  assert.ok(
    requests.some(
      (request) =>
        request.url === '/secure/app.hap' &&
        request.authorization === expectedAuth &&
        /^DroidStudioLite\//.test(request.userAgent)
    )
  );
});

test('reports authentication, HTML login page and package mismatch errors', async () => {
  const common = {
    platform: 'harmony',
    tempDir: path.join(root, 'downloads'),
    runCommand: async () => {
      throw new Error('installation must not start');
    }
  };

  await assert.rejects(
    installPackage({ ...common, url: `${baseUrl}/secure/app.hap` }),
    /HTTP 401/
  );
  await assert.rejects(
    installPackage({ ...common, url: `${baseUrl}/login` }),
    /网页而不是安装包/
  );
  await assert.rejects(
    installPackage({ ...common, url: `${baseUrl}/wrong.apk` }),
    /当前设备需要 \.hap/
  );
});

test('installs a local package directly without modifying or deleting it', async () => {
  const localPath = path.join(root, 'local app.apk');
  await writeFile(localPath, packageBytes);
  const progress = [];
  let installedArgs = [];

  const result = await installLocalPackage({
    platform: 'android',
    filePath: localPath,
    onProgress: (item) => progress.push(item),
    runCommand: async (args) => {
      installedArgs = args;
      return { stdout: 'Performing Streamed Install\nSuccess', stderr: '', code: 0 };
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.kind, 'apk');
  assert.equal(result.fileName, 'local app.apk');
  assert.equal(result.bytes, packageBytes.length);
  assert.deepEqual(installedArgs, ['install', '-r', localPath]);
  assert.deepEqual(progress, [{ phase: 'installing' }]);
  assert.equal(existsSync(localPath), true);
  assert.equal((await readFile(localPath)).equals(packageBytes), true);
});

test('installs a local HAP package on HarmonyOS', async () => {
  const localPath = path.join(root, 'harmony-local.hap');
  await writeFile(localPath, packageBytes);
  let installedArgs = [];

  const result = await installLocalPackage({
    platform: 'harmony',
    filePath: localPath,
    runCommand: async (args) => {
      installedArgs = args;
      return { stdout: 'install bundle successfully.', stderr: '', code: 0 };
    }
  });

  assert.equal(result.kind, 'hap');
  assert.equal(result.fileName, 'harmony-local.hap');
  assert.deepEqual(installedArgs, ['install', '-r', localPath]);
});

test('validates local package kind, existence, size and zip header', async () => {
  const common = {
    platform: 'android',
    runCommand: async () => {
      throw new Error('installation must not start');
    }
  };

  const hapPath = path.join(root, 'local.hap');
  await writeFile(hapPath, packageBytes);
  await assert.rejects(
    installLocalPackage({ ...common, filePath: hapPath }),
    /当前设备需要 \.apk/
  );

  const unknownPath = path.join(root, 'local.zip');
  await writeFile(unknownPath, packageBytes);
  await assert.rejects(
    installLocalPackage({ ...common, filePath: unknownPath }),
    /请选择 \.apk/
  );

  await assert.rejects(
    installLocalPackage({ ...common, filePath: path.join(root, 'missing.apk') }),
    /找不到/
  );
  await assert.rejects(
    installLocalPackage({ ...common, filePath: 'relative.apk' }),
    /绝对路径/
  );

  const emptyPath = path.join(root, 'empty.apk');
  await writeFile(emptyPath, Buffer.alloc(0));
  await assert.rejects(installLocalPackage({ ...common, filePath: emptyPath }), /为空/);

  const invalidPath = path.join(root, 'invalid.apk');
  await writeFile(invalidPath, 'not a zip package');
  await assert.rejects(
    installLocalPackage({ ...common, filePath: invalidPath }),
    /不是有效的 APK\/HAP/
  );
});
