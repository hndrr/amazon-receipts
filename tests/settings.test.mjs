import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { loadCloud } from './load-cloud.mjs';

const later = () => Date.now() + 3600000;
const expired = () => Date.now() - 1000;
const token = expiresAt => ({ accessToken: 'private-access-token', expiresAt });

test('接続状態はトークンを返さず、通信や認証画面を起動せずに取得できる', async () => {
  const { cloud, calls, flows } = loadCloud({
    store: { googleToken: token(later()), freeeToken: { ...token(later()), refreshToken: 'private-refresh-token' } },
  });
  const status = structuredClone(await cloud.connectionStatus());
  assert.deepEqual(status, { google: 'connected', freee: 'connected' });
  assert.ok(!JSON.stringify(status).includes('private-'));
  assert.equal(calls.length, 0);
  assert.equal(flows.length, 0);
});

test('未接続・Googleの期限切れ・freeeの自動更新可否を区別する', async () => {
  const empty = loadCloud();
  assert.deepEqual(structuredClone(await empty.cloud.connectionStatus()), { google: 'disconnected', freee: 'disconnected' });
  const refreshable = loadCloud({
    store: { googleToken: token(expired()), freeeToken: { ...token(expired()), refreshToken: 'refresh' } },
  });
  assert.deepEqual(structuredClone(await refreshable.cloud.connectionStatus()), { google: 'needs-auth', freee: 'connected' });
  const noRefresh = loadCloud({ store: { freeeToken: token(expired()) } });
  assert.equal((await noRefresh.cloud.connectionStatus()).freee, 'needs-auth');
});

for (const provider of ['google', 'freee']) {
  test(provider + 'だけの接続を解除し、もう一方の接続・設定・送信履歴を保つ', async () => {
    const { cloud, data } = loadCloud({
      settings: { driveEnabled: true, freeeEnabled: true, freeeCompanyId: '123', driveRoot: '領収書' },
      store: { googleToken: token(later()), freeeToken: token(later()), freeeSent: { '123/sent.pdf': 456 } },
    });
    const before = structuredClone(data);
    await cloud.disconnectCloud(provider);
    delete before[provider + 'Token'];
    assert.deepEqual(data, before);
    await assert.rejects(cloud.disconnectCloud('other'), /不明な接続先/);
  });
}

function loadBackground() {
  const { cloud, data } = loadCloud({ store: { googleToken: token(later()), freeeToken: token(later()) } });
  const listeners = [], clicks = [];
  let opened = 0;
  const optionsUrl = 'chrome-extension://test-extension/options.html';
  cloud.chrome.runtime = {
    getURL: path => 'chrome-extension://test-extension/' + path,
    async openOptionsPage() { opened++; },
    onMessage: { addListener: listener => listeners.push(listener) },
  };
  cloud.chrome.action = { onClicked: { addListener: listener => clicks.push(listener) } };
  cloud.importScripts = () => {};
  vm.runInContext(readFileSync(new URL('../background.js', import.meta.url), 'utf8'), cloud);
  const request = (cmd, sender, params = {}) => new Promise(resolve => {
    let handled = false;
    for (const listener of listeners) handled = listener({ cmd, ...params }, sender, resolve) || handled;
    if (!handled) resolve(undefined);
  });
  return { request, clicks, data, cloud, optionsUrl, opened: () => opened };
}

test('ツールバーとAmazonパネルから設定を開ける', async () => {
  const bg = loadBackground();
  await bg.clicks[0]();
  assert.equal(bg.opened(), 1);
  assert.equal((await bg.request('open-options', { tab: { id: 1 }, url: 'https://www.amazon.co.jp/your-orders/orders' })).ok, true);
  assert.equal(bg.opened(), 2);
  await bg.request('open-options', { tab: { id: 2 }, url: 'https://example.com/' });
  assert.equal(bg.opened(), 2);
});

test('接続状態・接続解除は設定画面からのみ実行できる', async () => {
  const bg = loadBackground();
  const amazon = { tab: { id: 1 }, url: 'https://www.amazon.co.jp/your-orders/orders' };
  assert.equal(await bg.request('connection-status', amazon), undefined);
  assert.equal(await bg.request('disconnect-google', amazon), undefined);
  assert.ok(bg.data.googleToken);
  assert.equal(await bg.request('disconnect-google', { url: bg.optionsUrl + '.other' }), undefined);
  const response = await bg.request('disconnect-google', { url: bg.optionsUrl + '?from=panel' });
  assert.equal(response.ok, true);
  assert.equal(bg.data.googleToken, undefined);
  assert.ok(bg.data.freeeToken);
});

const bytes = '%PDF-1.7\noriginal';
const filename = 'amazon_receipts_2026/20261108_Amazon_250-1234567-1234567_817_適格請求書.pdf';
function setupPdf(cmd) {
  const bg = loadBackground();
  Object.assign(bg.data, { localEnabled: true, localDirectory: 'selected' });
  bg.cloud.chrome.downloads = { download() { throw new Error('標準の保存先へは送らない'); } };
  bg.cloud.chrome.debugger = {
    async attach() {}, async detach() {},
    async sendCommand() { return { data: btoa(bytes) }; },
  };
  bg.cloud.fetch = async () => new Response(bytes, { headers: { 'Content-Type': 'application/pdf' } });
  const save = () => bg.request(cmd, { tab: { id: 1 }, url: 'https://www.amazon.co.jp/your-orders/orders' }, {
    url: 'https://www.amazon.co.jp/invoice.pdf', filename, noAmount: cmd === 'download',
  });
  return { ...bg, save };
}

for (const cmd of ['pdf', 'download']) {
  test(cmd + 'は選択した親フォルダへの保存が完了してから成功を返す', async () => {
    const bg = setupPdf(cmd);
    const writes = [];
    bg.cloud.saveToLocalFolder = async (blob, filename) => writes.push({ body: await blob.text(), filename });
    bg.cloud.sendToCloud = async () => { assert.equal(writes.length, 1); return { saved: [], errors: [] }; };
    const response = await bg.save();
    assert.deepEqual(writes, [{ body: bytes, filename }]);
    assert.equal(response.ok, true);
    assert.deepEqual(Array.from(response.saved), ['選択したフォルダ']);
  });

  test(cmd + 'は端末の保存失敗を報告し、有効なクラウドへPDFを送る', async () => {
    const bg = setupPdf(cmd);
    bg.cloud.saveToLocalFolder = async () => { throw new Error('書き込み不可'); };
    const failure = await bg.save();
    assert.equal(failure.ok, false);
    assert.match(failure.error, /端末: 書き込み不可/);

    Object.assign(bg.data, { driveEnabled: true, freeeEnabled: true });
    bg.cloud.uploadToDrive = async () => { throw new Error('接続失敗'); };
    bg.cloud.uploadToFreee = async (blob, name, meta) => {
      assert.equal(await blob.text(), bytes);
      assert.equal(name, filename);
      assert.equal(meta.noAmount, cmd === 'download');
    };
    assert.deepEqual(structuredClone(await bg.save()), {
      ok: true, saved: ['freee'], warns: ['端末: 書き込み不可', 'Drive: 接続失敗'],
    });
  });
}

test('標準のダウンロードが中断した場合も保存結果を分ける', async () => {
  const bg = setupPdf('pdf');
  Object.assign(bg.data, { localDirectory: 'downloads', driveEnabled: true });
  Object.assign(bg.cloud, { setTimeout, clearTimeout });
  bg.cloud.chrome.downloads = {
    async download() { return 1; },
    onChanged: { addListener() {}, removeListener() {} },
    async search() { return [{ state: 'interrupted', error: 'FILE_FAILED' }]; },
  };
  bg.cloud.uploadToDrive = async () => {};
  const result = await bg.save();
  assert.deepEqual(Array.from(result.saved), ['Google Drive']);
  assert.match(result.warns[0], /端末: .*FILE_FAILED/);
});

test('AmazonがPDFを返さなかった場合はどの保存先にも書き込まない', async () => {
  const bg = setupPdf('download');
  bg.cloud.fetch = async () => new Response('<html>Sign in</html>');
  const writes = [];
  bg.cloud.saveToLocalFolder = async () => writes.push('local');
  bg.cloud.sendToCloud = async () => writes.push('cloud');
  assert.match((await bg.save()).error, /PDF ではない/);
  assert.deepEqual(writes, []);
});
