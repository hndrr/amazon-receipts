import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { loadCloud } from './load-cloud.mjs';

const html = readFileSync(new URL('../options.html', import.meta.url), 'utf8');
const localFiles = readFileSync(new URL('../local-files.js', import.meta.url), 'utf8');
const script = readFileSync(new URL('../options.js', import.meta.url), 'utf8');

async function loadOptions({ permission = 'prompt', settings = {}, granted = true, confirmed = true } = {}) {
  const { cloud, data } = loadCloud({ settings: { localDirectory: 'selected', ...settings } });
  const elements = {};
  for (const [tag, id] of html.matchAll(/<[^>]*\bid="([^"]+)"[^>]*>/g)) {
    elements[id] = { type: tag.includes('type="checkbox"') ? 'checkbox' : 'text', value: '', dataset: {} };
  }
  const requests = [], commands = [];
  const folder = {
    name: 'Test',
    async queryPermission() { return permission; },
    async requestPermission({ mode }) {
      requests.push(mode);
      permission = 'granted';
      return permission;
    },
  };
  const hosts = [];
  cloud.chrome.permissions.request = async args => { hosts.push(...args.origins); return granted; };
  const state = { google: { state: 'disconnected' }, freee: { state: 'disconnected' }, hasHistory: true };
  cloud.chrome.runtime = { async sendMessage(input) {
    commands.push(input);
    if (input.cmd === 'save-settings') await cloud.saveSettings(input.settings);
    if (input.cmd.startsWith('connect-')) {
      const provider = input.cmd.split('-')[1];
      state[provider] = { state: 'connected', destination: 'テスト送信先', configured: true, binding: 'confirmed' };
    }
    if (input.cmd.startsWith('disconnect-')) return { ok: true, data: { revoked: false } };
    return { ok: true, data: structuredClone(state) };
  } };
  const context = vm.createContext({
    chrome: cloud.chrome,
    window: { confirm: () => confirmed, addEventListener() {}, showDirectoryPicker() {} },
    document: { getElementById: id => elements[id], querySelectorAll: () => [] },
  });
  vm.runInContext(readFileSync(new URL('../cloud-permissions.js', import.meta.url), 'utf8'), context);
  vm.runInContext(localFiles, context);
  context.localFolderHandle = async () => folder;
  await vm.runInContext(script, context);
  const save = () => elements.settingsForm.onsubmit({ preventDefault() {} });
  return { elements, data, commands, requests, save, hosts };
}

test('親フォルダの再許可はユーザー操作時に求め、許可済みなら再度求めない', async () => {
  const { elements, requests, save } = await loadOptions();
  assert.equal(elements.localFolderStatus.textContent, '許可が必要');
  assert.equal(elements.allowLocalFolder.hidden, false);
  assert.deepEqual(requests, []);
  await elements.allowLocalFolder.onclick();
  assert.equal(elements.localFolderStatus.textContent, '書き込み許可済み');
  assert.equal(elements.allowLocalFolder.hidden, true);
  await save();
  assert.deepEqual(requests, ['readwrite']);
});

test('設定の保存でも再許可を求め、拒否されている場合は変更を保存しない', async () => {
  const prompt = await loadOptions();
  await prompt.save();
  assert.deepEqual(prompt.requests, ['readwrite']);
  assert.equal(prompt.data.localEnabled, true);
  const denied = await loadOptions({ permission: 'denied' });
  assert.equal(denied.elements.localFolderStatus.textContent, 'アクセス不可');
  await denied.save();
  assert.equal(denied.elements.msg.dataset.error, 'true');
  assert.equal(denied.data.localEnabled, undefined);
  assert.deepEqual(denied.requests, []);
});

test('同意と対象ホストの許可が必要で、権限拒否時には接続しない', async () => {
  const { elements, hosts, commands } = await loadOptions({ granted: false });
  elements.googleClientId.value = 'google';
  await elements.connectGoogle.onclick();
  assert.deepEqual(hosts, []);
  elements.googleConsent.checked = true;
  await elements.connectGoogle.onclick();
  assert.deepEqual(hosts, ['https://www.googleapis.com/*', 'https://oauth2.googleapis.com/*']);
  assert.equal(elements.googleConnectionNote.dataset.error, 'true');
  assert.equal(commands.some(c => c.cmd === 'connect-google'), false);
});

test('対象サービスの資格情報だけを送る。接続後も明示的に保存をオンにするまで無効', async () => {
  const { elements, commands, requests, data, hosts } = await loadOptions();
  elements.googleClientId.value = 'google';
  elements.freeeClientId.value = 'freee';
  elements.freeeClientSecret.value = 'secret';
  elements.googleConsent.checked = true;
  await elements.connectGoogle.onclick();
  const g = commands.find(c => c.cmd === 'connect-google');
  assert.equal(g.clientId, 'google');
  assert.equal(g.secret, undefined);
  elements.freeeConsent.checked = true;
  await elements.connectFreee.onclick();
  const f = commands.find(c => c.cmd === 'connect-freee');
  assert.equal(f.secret, 'secret');
  assert.deepEqual(hosts.slice(-2), ['https://accounts.secure.freee.co.jp/*', 'https://api.freee.co.jp/*']);
  assert.equal(elements.freeeClientSecret.value, '');
  assert.equal(elements.freeeDestination.textContent, 'テスト送信先');
  assert.equal(elements.driveEnabled.checked, false);
  assert.equal(elements.freeeEnabled.checked, false);
  assert.deepEqual(data, { localDirectory: 'selected' });
  assert.deepEqual(requests, []);
});

test('解除や履歴削除の確認キャンセルと手動解除案内', async () => {
  const cancel = await loadOptions({ confirmed: false });
  await cancel.elements.disconnectGoogle.onclick();
  await cancel.elements.clearHistory.onclick();
  assert.deepEqual(cancel.commands.map(c => c.cmd), ['connection-status']);
  const { elements } = await loadOptions();
  await elements.disconnectFreee.onclick();
  assert.equal(elements.freeeManual.hidden, false);
  assert.match(elements.freeeConnectionNote.textContent, /失効を確認できません/);
});
