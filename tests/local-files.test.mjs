import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const filename = 'amazon_receipts_2026/20261108_Amazon_250-1234567-1234567_817_適格請求書.pdf';
function writer(permission = 'granted') {
  const writes = [];
  const context = vm.createContext({});
  vm.runInContext(readFileSync(new URL('../local-files.js', import.meta.url), 'utf8'), context);
  context.localFolderHandle = async () => ({
    async queryPermission() { return permission; },
    async getDirectoryHandle(name, options) {
      writes.push({ directory: name, create: options.create });
      return { async getFileHandle(name, options) {
        writes.push({ file: name, create: options.create });
        return { async createWritable() {
          return {
            async write(blob) { writes.push({ bytes: await blob.text() }); },
            async close() { writes.push({ closed: true }); },
            async abort() { writes.push({ aborted: true }); },
          };
        } };
      } };
    },
  });
  return { context, writes };
}

test('選択した親フォルダの下に従来の年フォルダを作り、元のPDFを保存する', async () => {
  const { context, writes } = writer();
  await context.saveToLocalFolder(new Blob(['%PDF-1.7\n元のPDF']), filename);
  assert.deepEqual(writes, [
    { directory: 'amazon_receipts_2026', create: true },
    { file: filename.split('/')[1], create: true },
    { bytes: '%PDF-1.7\n元のPDF' }, { closed: true },
  ]);
});

test('アクセスが失効しても別の親フォルダへ保存せず、フォルダも作らない', async () => {
  for (const permission of ['prompt', 'denied']) {
    const { context, writes } = writer(permission);
    const guidance = permission === 'prompt' ? /アクセスを許可/ : /親フォルダを選び直して/;
    await assert.rejects(context.saveToLocalFolder(new Blob(['%PDF']), filename), guidance);
    assert.deepEqual(writes, []);
  }
});

test('親フォルダからの脱出・絶対パス・Windowsで使えない名前を拒否する', async () => {
  const { context, writes } = writer();
  for (const name of ['../outside.pdf', '/tmp/outside.pdf', 'C:\\Users\\outside.pdf',
    'amazon_receipts_2026/../outside.pdf', 'amazon_receipts_2026/CON.pdf',
    'amazon_receipts_2026/file?.pdf', 'amazon_receipts_2026/.hidden.pdf']) {
    await assert.rejects(context.saveToLocalFolder(new Blob(['%PDF']), name), /ファイル名が不正/);
  }
  assert.deepEqual(writes, []);
  // 失敗の後も次の保存を実行できる。
  await context.saveToLocalFolder(new Blob(['%PDF']), filename);
  assert.equal(writes.at(-1).closed, true);
});
