import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const read = f => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const manifest = JSON.parse(read('manifest.json'));
const packaged = JSON.parse(read('scripts/package.mjs').match(/const FILES = (\[[^\]]*\])/)[1].replace(/'/g, '"'));

test('manifest が指すファイルがあり、zip に入る', () => {
  const referenced = [
    manifest.background.service_worker,
    ...manifest.content_scripts.flatMap(c => [...(c.js || []), ...(c.css || [])]),
    'manifest.json', manifest.options_ui.page, 'PRIVACY.md', 'TERMS.md', 'policy.html', 'policy.js', 'LICENSE',
    ...[...read(manifest.background.service_worker).matchAll(/importScripts\('([^']+)'\)/g)].map(m => m[1]),
    ...[...read('options.html').matchAll(/<script src="([^"]+)"/g)].map(m => m[1]),
    ...[...read('options.html').matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(m => m[1]),
  ];
  for (const f of referenced) {
    assert.ok(existsSync(new URL(`../${f}`, import.meta.url)), `${f} がない`);
    assert.ok(packaged.includes(f), `${f} が zip に入らない`);
  }
});

test('拡張IDを固定する key と、送り先の通信先がそろっている', () => {
  assert.ok(manifest.key);
  assert.notEqual(manifest.background.service_worker, 'background.js', '旧版のワーカーを再利用しない');
  assert.deepEqual(manifest.host_permissions, ['https://www.amazon.co.jp/*']);
  const requested = [...read('cloud-permissions.js').matchAll(/'(https:[^']+)'/g)].map(m => m[1]);
  assert.deepEqual(manifest.optional_host_permissions.toSorted(), requested.toSorted());
  for (const host of ['https://www.googleapis.com/*', 'https://oauth2.googleapis.com/*', 'https://accounts.secure.freee.co.jp/*', 'https://api.freee.co.jp/*']) {
    assert.ok(manifest.optional_host_permissions.includes(host), host);
  }
  assert.ok(manifest.permissions.includes('identity'));
  assert.ok(manifest.permissions.includes('storage'));
});
