import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { transform } from 'esbuild';

const source = await readFile(
  new URL('../src/lib/installUrlCache.ts', import.meta.url),
  'utf8'
);
const { code } = await transform(source, {
  loader: 'ts',
  format: 'esm',
  target: 'node20'
});

const store = new Map();
globalThis.window = {
  localStorage: {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value)
  }
};

const { cacheInstallUrl, loadCachedInstallUrl, sanitizeInstallUrl } = await import(
  `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
);

test('normalizes http(s) URLs and strips embedded credentials', () => {
  assert.equal(
    sanitizeInstallUrl(' https://alice:secret@example.com/builds/app.apk '),
    'https://example.com/builds/app.apk'
  );
  assert.equal(
    sanitizeInstallUrl('http://example.com/app.apk?build=88'),
    'http://example.com/app.apk?build=88'
  );
  assert.equal(sanitizeInstallUrl('file:///C:/builds/app.apk'), '');
  assert.equal(sanitizeInstallUrl('not a url'), '');
  assert.equal(sanitizeInstallUrl('   '), '');
});

test('keeps only the most recent URL', () => {
  cacheInstallUrl('https://example.com/builds/first.apk');
  cacheInstallUrl('https://example.com/builds/second.apk');

  assert.equal(store.size, 1);
  assert.equal(loadCachedInstallUrl(), 'https://example.com/builds/second.apk');
});

test('does not overwrite the cache with an invalid URL', () => {
  cacheInstallUrl('https://example.com/builds/keep.apk');
  cacheInstallUrl('not a url');

  assert.equal(loadCachedInstallUrl(), 'https://example.com/builds/keep.apk');
});
