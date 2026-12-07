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
  parseBundleNames,
  parseDeviceId,
  parseHdcTargets,
  parseHilogLine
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
