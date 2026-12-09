import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { transform } from 'esbuild';

const source = await readFile(new URL('../electron/parsers.ts', import.meta.url), 'utf8');
const { code } = await transform(source, {
  loader: 'ts',
  format: 'esm',
  target: 'node20'
});
const {
  makeDeviceId,
  modeToOctal,
  normalizePairingCode,
  parseAdbPackages,
  parseAdbPairResult,
  parseBundleNames,
  parseDeviceAddress,
  parseDeviceId,
  parseHdcTargets,
  parseHilogLine,
  parseWirelessConnectResult
} = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);

test('parses installed bundle names from bm dump output', () => {
  const output = [
    'ID: 100:',
    '\tcom.example.demo',
    '\tcom.droi.tong',
    '\tcom.ohos.settings',
    '\t[Fail] something',
    'ID: 101:',
    '\tcom.example.demo',
    ''
  ].join('\n');
  assert.deepEqual(parseBundleNames(output), [
    'com.droi.tong',
    'com.example.demo',
    'com.ohos.settings'
  ]);
  assert.deepEqual(parseBundleNames(''), []);
});

test('parses installed Android package names from pm list output', () => {
  const output = [
    'package:com.example.demo',
    'package:android',
    'package:com.android.settings',
    'package:com.example.demo',
    'package:com.example.bad name',
    'WARNING: linker: unused',
    ''
  ].join('\r\n');
  assert.deepEqual(parseAdbPackages(output), [
    'android',
    'com.android.settings',
    'com.example.demo'
  ]);
  assert.deepEqual(parseAdbPackages(''), []);
  assert.deepEqual(parseAdbPackages('Error: device offline'), []);
});

test('parses verbose and plain hdc target lists', () => {
  const verbose = [
    'FMR0223C13000689          USB     Connected       localhost       hdc',
    '127.0.0.1:5555            TCP     Offline         localhost       hdc',
    'ABCDEF12                  USB     Unauthorized    localhost       hdc',
    '[Empty]'
  ].join('\n');
  assert.deepEqual(parseHdcTargets(verbose), [
    { key: 'FMR0223C13000689', state: 'device', transport: 'USB' },
    { key: '127.0.0.1:5555', state: 'offline', transport: 'TCP' },
    { key: 'ABCDEF12', state: 'unauthorized', transport: 'USB' }
  ]);

  assert.deepEqual(
    parseHdcTargets('3EV0225314001680\t\tUSB\tConnected\tlocalhost\thdc'),
    [{ key: '3EV0225314001680', state: 'device', transport: 'USB' }]
  );

  assert.deepEqual(parseHdcTargets('ABC123\n127.0.0.1:8710\n[Empty]\n'), [
    { key: 'ABC123', state: 'device' },
    { key: '127.0.0.1:8710', state: 'device' }
  ]);

  assert.deepEqual(
    parseHdcTargets(
      [
        'Connect-key            Device-ID        Status    Type',
        'Connect server failed.',
        '[Fail]Device not founded or connected.',
        '[Empty]'
      ].join('\n')
    ),
    []
  );
});

test('parses hilog lines including tags that contain colons', () => {
  assert.deepEqual(
    parseHilogLine(
      '04-19 17:02:14.735  5394  5394 I A03200/testTag: this is a info level hilog'
    ),
    {
      date: '04-19',
      time: '17:02:14.735',
      pid: 5394,
      tid: 5394,
      level: 'I',
      tag: 'A03200/testTag',
      message: 'this is a info level hilog'
    }
  );

  assert.equal(
    parseHilogLine(
      '11-15 16:36:21.802  2809  2831 E C02D06/XCollie: Send kick,foundation to hungtask Successful'
    )?.tag,
    'C02D06/XCollie'
  );
  assert.equal(
    parseHilogLine(
      '11-15 16:36:21.911  1134  1723 I C02B01/HrilExt: [Notify-(a.cpp:440)] RilExt: done'
    )?.tag,
    'C02B01/HrilExt'
  );
  assert.equal(
    parseHilogLine(
      '12-07 14:55:45.720  3852 14668 I A00F00/com.huawei.hmos.aidataservice/CA170005394: [PeriodicTimeAbility:88]: OnData'
    )?.tag,
    'A00F00/com.huawei.hmos.aidataservice/CA170005394'
  );
  assert.equal(parseHilogLine('OpenHarmony device connector'), null);
});

test('parses prefixed device ids without losing serial colons', () => {
  assert.deepEqual(parseDeviceId('adb:ABC123'), { platform: 'android', serial: 'ABC123' });
  assert.deepEqual(parseDeviceId('hdc:127.0.0.1:5555'), {
    platform: 'harmony',
    serial: '127.0.0.1:5555'
  });
  assert.equal(makeDeviceId('harmony', 'ABC123'), 'hdc:ABC123');
  assert.throws(() => parseDeviceId('ABC123'), /无效的设备标识/);
  assert.throws(() => parseDeviceId('ios:ABC123'), /未知的设备类型/);
});

test('converts ls permission bits to chmod octal modes', () => {
  assert.equal(modeToOctal('-rw-r--r--'), '644');
  assert.equal(modeToOctal('drwxr-xr-x'), '755');
  assert.equal(modeToOctal('drwxrwx--x'), '771');
  assert.equal(modeToOctal('lrwxrwxrwx'), '777');
  assert.equal(modeToOctal('invalid'), '644');
});

test('normalizes wireless device addresses', () => {
  assert.deepEqual(parseDeviceAddress('192.168.1.8:5555'), {
    host: '192.168.1.8',
    port: 5555,
    text: '192.168.1.8:5555'
  });
  assert.deepEqual(parseDeviceAddress(' phone.local '), {
    host: 'phone.local',
    port: undefined,
    text: 'phone.local'
  });
  assert.deepEqual(parseDeviceAddress('[fe80::1]:8710'), {
    host: 'fe80::1',
    port: 8710,
    text: '[fe80::1]:8710'
  });
  assert.deepEqual(parseDeviceAddress('fe80::1'), {
    host: 'fe80::1',
    port: undefined,
    text: '[fe80::1]'
  });
  assert.throws(() => parseDeviceAddress(''), /请输入设备地址/);
  assert.throws(() => parseDeviceAddress('-s 192.168.1.8:5555'), /格式不正确/);
  assert.throws(() => parseDeviceAddress('192.168.1.8:0'), /端口范围/);
  assert.throws(() => parseDeviceAddress('192.168.1.8:70000'), /端口/);
  assert.throws(() => parseDeviceAddress('192.168.1.8:5555 extra'), /不能包含空格/);
});

test('validates pairing codes and parses adb pair results', () => {
  assert.equal(normalizePairingCode(' 123456 '), '123456');
  assert.throws(() => normalizePairingCode('12345'), /6 位数字/);
  assert.throws(() => normalizePairingCode('12345a'), /6 位数字/);

  assert.equal(
    parseAdbPairResult('Successfully paired to 192.168.1.8:37123 [guid=adb-ABC]')
      .ok,
    true
  );
  assert.equal(parseAdbPairResult('Failed: Wrong password', 1).ok, false);
  assert.equal(parseAdbPairResult('', 0).ok, false);
});

test('parses wireless connect results for Android and HarmonyOS', () => {
  assert.equal(
    parseWirelessConnectResult('android', 'connected to 192.168.1.8:5555').ok,
    true
  );
  assert.equal(
    parseWirelessConnectResult('android', 'already connected to 192.168.1.8:5555').ok,
    true
  );
  assert.equal(
    parseWirelessConnectResult(
      'android',
      'failed to connect to 192.168.1.8:5555: Connection refused'
    ).ok,
    false
  );
  assert.equal(parseWirelessConnectResult('harmony', 'Connect OK').ok, true);
  assert.equal(
    parseWirelessConnectResult('harmony', '[Fail]Connect failed', 1).ok,
    false
  );
});
