import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { loadCloud } from './load-cloud.mjs';

function loadBackground() {
  const { cloud, data } = loadCloud();
  const listeners = [], clicks = [];
  let opened = 0;
  const optionsUrl = 'chrome-extension://test-extension/options.html';
  cloud.chrome.runtime = {
    id: 'test-extension', onInstalled: { addListener() {} }, onStartup: { addListener() {} },
    getURL: path => 'chrome-extension://test-extension/' + path,
    async openOptionsPage() { opened++; },
    onMessage: { addListener: listener => listeners.push(listener) },
  };
  cloud.chrome.action = { onClicked: { addListener: listener => clicks.push(listener) } };
  vm.runInContext(readFileSync(new URL('../local-files.js', import.meta.url), 'utf8'), cloud);
  cloud.importScripts = () => {};
  vm.runInContext(readFileSync(new URL('../background.js', import.meta.url), 'utf8'), cloud);
  const request = (cmd, sender, params = {}) => new Promise(resolve => {
    let handled = false;
    for (const listener of listeners) handled = listener({ cmd, ...params }, { frameId: 0, id: 'test-extension', ...sender }, resolve) || handled;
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
  await bg.cloud.writePrivate('googleAuth', { legacy: true, clientId: 'google' });
  await bg.cloud.writePrivate('freeeAuth', { legacy: true, clientId: 'freee' });
  const amazon = { tab: { id: 1 }, url: 'https://www.amazon.co.jp/your-orders/orders' };
  assert.equal(await bg.request('connection-status', amazon), undefined);
  assert.equal(await bg.request('disconnect-google', amazon), undefined);

  assert.equal(await bg.request('disconnect-google', { url: bg.optionsUrl + '.other' }), undefined);
  assert.ok(bg.data.googleAuth);
  const response = await bg.request('disconnect-google', { url: bg.optionsUrl + '?from=panel' });
  assert.equal(response.ok, true);
  assert.equal(bg.data.googleAuth, undefined);
  assert.ok(bg.data.freeeAuth);
});

const bytes = '%PDF-1.7\noriginal';
const filename = 'amazon_receipts_2025/20250314_Amazon_000-0000000-0000001_0.pdf';
const invoice = filename.replace('.pdf', '_請求書類.pdf');
function setupPdf(cmd) {
  const bg = loadBackground();
  Object.assign(bg.data, { localEnabled: true, localDirectory: 'selected' });
  bg.cloud.chrome.downloads = { download() { throw new Error('標準の保存先へは送らない'); } };
  bg.cloud.chrome.debugger = {
    async attach() {}, async detach() {},
    async sendCommand() { return { data: btoa(bytes) }; },
  };
  bg.cloud.fetch = async () => new Response(bytes, { headers: { 'Content-Type': 'application/pdf' } });
  const save = metadata => bg.request(cmd, { tab: { id: 1 }, url: 'https://www.amazon.co.jp/your-orders/orders' }, {
    url: 'https://www.amazon.co.jp/invoice.pdf', filename: cmd === 'pdf' ? filename : invoice, metadata,
  });
  return { ...bg, save };
}

test('印刷開始後にfreeeを再接続しても別事業所には送らず、端末保存は維持', async () => {
  const bg = setupPdf('pdf');
  const auth = (id) => bg.cloud.writePrivate('freeeAuth', { companyId: id, binding: id }, { freeeEnabled: true });
  await auth('123');
  bg.cloud.chrome.debugger.sendCommand = async () => {
    await auth('456');
    return { data: btoa(bytes) };
  };
  bg.cloud.saveToLocalFolder = async () => {};
  let sent = false;
  bg.cloud.uploadToFreeeNow = async () => { sent = true; };
  const result = await bg.save();
  assert.equal(sent, false);
  assert.deepEqual(Array.from(result.saved), ['選択したフォルダ']);
  assert.match(result.warns[0], /接続先が変わりました/);
});

for (const cmd of ['pdf', 'download']) {
  const expectedName = cmd === 'pdf' ? filename : invoice;
  test(cmd + 'は選択した親フォルダへの保存が完了してから成功を返す', async () => {
    const bg = setupPdf(cmd);
    const writes = [];
    bg.cloud.saveToLocalFolder = async (blob, filename) => writes.push({ body: await blob.text(), filename });
    bg.cloud.sendToCloud = async () => { assert.equal(writes.length, 1); return { saved: [], errors: [] }; };
    const response = await bg.save();
    assert.deepEqual(writes, [{ body: bytes, filename: expectedName }]);
    assert.equal(response.ok, true);
    assert.deepEqual(Array.from(response.saved), ['選択したフォルダ']);
  });

  test(cmd + 'は端末の保存失敗を報告し、有効なクラウドへPDFを送る', async () => {
    const bg = setupPdf(cmd);
    bg.cloud.saveToLocalFolder = async () => { throw new Error('書き込み不可'); };
    const failure = await bg.save();
    assert.equal(failure.ok, false);
    assert.match(failure.error, /端末: 書き込み不可/);

    await bg.cloud.writePrivate('freeeAuth', { binding: 'connected' }, { driveEnabled: true, freeeEnabled: true });
    bg.cloud.uploadToDrive = async () => { throw new Error('接続失敗'); };
    const receipt = { documentType: 'receipt', amount: 0 };
    bg.cloud.uploadToFreee = async (blob, name, binding, metadata) => {
      assert.equal(await blob.text(), bytes);
      assert.equal(name, expectedName);
      assert.equal(binding, 'connected');
      assert.deepEqual(metadata, cmd === 'pdf' ? receipt : undefined);
    };
    assert.deepEqual(structuredClone(await bg.save(receipt)), {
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

test('注文履歴以外、サブフレーム、別の拡張からの保存要求を無視する', async () => {
  const bg = loadBackground();
  const valid = { tab: { id: 1 }, url: 'https://www.amazon.co.jp/your-orders/orders' };
  for (const bad of [{ frameId: 1 }, { id: 'other' }, { url: valid.url + '-fake' },
    { url: 'https://www.amazon.co.jp/' }, { url: 'https://example.com/your-orders/orders' }]) {
    for (const cmd of ['pdf', 'download']) assert.equal(await bg.request(cmd, { ...valid, ...bad }, { filename }), undefined);
  }
});

test('履歴削除は設定画面からだけ可能。接続を維持する', async () => {
  const bg = loadBackground();
  await bg.cloud.writePrivate('sentHistory', { sample: 123 });
  await bg.cloud.writePrivate('freeeAuth', { binding: 'current' });
  const sender = { url: 'https://www.amazon.co.jp/your-orders/orders', tab: { id: 1 } };
  assert.equal(await bg.request('clear-history', sender), undefined);
  assert.ok(bg.data.sentHistory);
  assert.equal((await bg.request('clear-history', { url: bg.optionsUrl })).ok, true);
  assert.equal(bg.data.sentHistory, undefined);
  assert.ok(bg.data.freeeAuth);
});
