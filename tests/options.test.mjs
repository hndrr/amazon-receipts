import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { loadCloud } from './load-cloud.mjs';

const html = readFileSync(new URL('../options.html', import.meta.url), 'utf8');
const localFiles = readFileSync(new URL('../local-files.js', import.meta.url), 'utf8');
const script = readFileSync(new URL('../options.js', import.meta.url), 'utf8');

async function loadOptions({ permission = 'prompt', settings = {}, granted = true, confirmed = true, cancelPicker = false } = {}) {
  const { cloud, data } = loadCloud({ settings: { localDirectory: 'selected', ...settings } });
  const elements = {};
  for (const [tag, id] of html.matchAll(/<[^>]*\bid="([^"]+)"[^>]*>/g)) {
    elements[id] = { type: tag.includes('type="checkbox"') ? 'checkbox' : 'text', value: '', dataset: {} };
  }
  const requests = [], commands = [], pickerCalls = [];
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
  const listeners = {};
  const context = vm.createContext({
    chrome: cloud.chrome,
    navigator: { locks: { request: (_name, fn) => fn() } },
    window: { confirm: () => confirmed, addEventListener(type, handle) { listeners[type] = handle; },
      async showDirectoryPicker(options) {
        pickerCalls.push(options);
        if (cancelPicker) throw new DOMException('cancel', 'AbortError');
        return { ...folder, name: '変更後' };
      } },
    document: { getElementById: id => elements[id], querySelectorAll: () => [] },
  });
  vm.runInContext(readFileSync(new URL('../cloud-permissions.js', import.meta.url), 'utf8'), context);
  vm.runInContext(localFiles, context);
  let current = folder;
  context.localFolderHandle = async (...args) => {
    if (args.length) current = args[0];
    return current;
  };
  await vm.runInContext(script, context);
  const save = () => elements.settingsForm.onsubmit({ preventDefault() {} });
  return { elements, data, commands, requests, pickerCalls, save, hosts, listeners, state, folder: () => current };
}

for (const action of ['choose', 'downloads']) {
  test(action + '：別画面で接続先が変わり保存が拒否されても元の親フォルダを維持', async () => {
    const { elements, folder, save, data } = await loadOptions({ permission: 'granted' });
    const original = folder();
    elements.googleClientId.value = 'google';
    await elements.connectGoogle.onclick();
    elements.driveEnabled.checked = true;
    if (action === 'choose') await elements.chooseLocalFolder.onclick();
    else {
      elements.localDirectory.value = action;
      await elements.localDirectory.onchange();
    }
    assert.equal(elements.localDirectory.value, action === 'choose' ? 'selected' : 'downloads');
    await save();
    assert.match(elements.msg.textContent, /接続先/);
    assert.equal(data.localDirectory, 'selected');
    assert.equal(folder(), original);
  });
}

test('設定画面へ戻ると送信履歴の有無が反映され、編集途中の入力は保持', async () => {
  const { elements, state, listeners } = await loadOptions();
  elements.driveRoot.value = '入力中';
  for (const hasHistory of [false, true]) {
    state.hasHistory = hasHistory;
    await listeners.focus();
    assert.equal(elements.clearHistory.disabled, !hasHistory);
    assert.equal(elements.driveRoot.value, '入力中');
  }
});

test('端末保存がオフの間は選択欄を無効にし、選択済みの親フォルダを保持する', async () => {
  const { elements, requests } = await loadOptions({ settings: { localEnabled: false } });
  assert.equal(elements.localDirectory.disabled, true);
  assert.equal(elements.chooseLocalFolder.hidden, true);
  elements.localEnabled.checked = true;
  await elements.localEnabled.onchange();
  assert.equal(elements.localDirectory.disabled, false);
  assert.equal(elements.chooseLocalFolder.hidden, false);
  assert.equal(elements.localFolderName.textContent, 'Test');
  assert.equal(elements.allowLocalFolder.hidden, false);
  elements.localEnabled.checked = false;
  await elements.localEnabled.onchange();
  assert.equal(elements.allowLocalFolder.hidden, true);
  assert.equal(elements.localDirectory.disabled, true);
  assert.equal(elements.localDirectory.value, 'selected');
  assert.deepEqual(requests, []);
});

test('保存先の切り替えではダイアログを開かず、フォルダを選ぶ操作でだけ開く', async () => {
  const { elements, pickerCalls, save, folder } = await loadOptions({ permission: 'granted' });
  const original = folder();
  for (const value of ['downloads', 'selected']) {
    elements.localDirectory.value = value;
    await elements.localDirectory.onchange();
    assert.equal(elements.localFolderName.hidden, false);
    assert.equal(elements.localFolderName.textContent, original.name);
    assert.equal(elements.localDirectory.disabled, false);
  }
  assert.equal(pickerCalls.length, 0);
  await elements.chooseLocalFolder.onclick();
  assert.equal(pickerCalls.length, 1);
  assert.equal(pickerCalls[0].startIn, original);
  assert.equal(elements.localFolderName.textContent, '変更後');
  assert.equal(folder(), original);
  await save();
  assert.equal(folder().name, '変更後');
});

for (const localDirectory of ['downloads', 'selected']) {
  test(localDirectory + '：フォルダ選択をキャンセルすると保存先が元に戻る', async () => {
    const { elements, folder, save, data } = await loadOptions({
      settings: { localDirectory }, cancelPicker: true, permission: 'granted',
    });
    const original = folder();
    await elements.chooseLocalFolder.onclick();
    assert.equal(elements.localDirectory.value, localDirectory);
    assert.equal(elements.msg.textContent, undefined);
    await save();
    assert.equal(data.localDirectory, localDirectory);
    assert.equal(folder(), localDirectory === 'selected' ? original : null);
  });
}

for (const [provider, connectId, enabledId] of [
  ['google', 'connectGoogle', 'driveEnabled'],
  ['freee', 'connectFreee', 'freeeEnabled'],
]) {
  test(provider + '：接続後に送信先の下に保存欄を表示し、解除後はチェックを外して隠す', async () => {
    const { elements, state, listeners } = await loadOptions();
    const options = elements[provider + 'SaveOptions'];
    const enabled = elements[enabledId];
    const controls = Object.keys(elements);
    assert.ok(controls.indexOf(connectId) < controls.indexOf(provider + 'Destination'));
    assert.ok(controls.indexOf(provider + 'Destination') < controls.indexOf(enabledId));
    assert.equal(options.hidden, true);
    assert.equal(enabled.disabled, true);
    state[provider] = { state: 'connected', binding: 'new', destination: '送信先' };
    await listeners.focus();
    assert.equal(options.hidden, false);
    assert.equal(enabled.disabled, false);
    assert.equal(enabled.checked, false);
    enabled.checked = true;
    state[provider] = { state: 'disconnected' };
    await listeners.focus();
    assert.equal(enabled.checked, false);
    assert.equal(enabled.disabled, true);
    assert.equal(options.hidden, true);
  });
}

test('自動認証待ちも連携済みと表示し、ほかのタブで再認証が必要になったら反映する', async () => {
  const { state, elements, listeners } = await loadOptions();
  state.google = { binding: 'google', state: 'silent' };
  await listeners.focus();
  assert.equal(elements.googleStatus.textContent, '連携済み');
  assert.equal(elements.googleSaveOptions.hidden, false);
  elements.driveEnabled.checked = true;
  state.google.state = 'connected';
  await listeners.focus();
  assert.equal(elements.googleStatus.textContent, '連携済み');
  assert.equal(elements.driveEnabled.checked, true);
  state.google.state = 'needs-auth';
  await listeners.focus();
  assert.equal(elements.googleStatus.textContent, '再接続が必要');
  assert.equal(elements.googleSaveOptions.hidden, true);
  assert.equal(elements.driveEnabled.disabled, true);
  assert.equal(elements.driveEnabled.checked, false);
});

test('親フォルダの再許可はユーザー操作時に求め、許可済みなら再度求めない', async () => {
  const { elements, requests, save } = await loadOptions();
  assert.equal(elements.localFolderNote.textContent, '');
  assert.equal(elements.allowLocalFolder.hidden, false);
  assert.deepEqual(requests, []);
  await elements.allowLocalFolder.onclick();
  assert.equal(elements.localFolderNote.textContent, '');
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
  assert.match(denied.elements.localFolderNote.textContent, /選び直し/);
  await denied.save();
  assert.equal(denied.elements.msg.dataset.error, 'true');
  assert.equal(denied.data.localEnabled, undefined);
  assert.deepEqual(denied.requests, []);
});

test('接続設定が未入力のときやホスト権限が拒否されたときは接続しない', async () => {
  const { elements, hosts, commands } = await loadOptions({ granted: false });
  await elements.connectGoogle.onclick();
  assert.deepEqual(hosts, []);
  elements.googleClientId.value = 'google';
  await elements.connectGoogle.onclick();
  assert.deepEqual(hosts, ['https://www.googleapis.com/*', 'https://oauth2.googleapis.com/*']);
  assert.equal(elements.googleConnectionNote.dataset.error, 'true');
  assert.equal(elements.googleSaveOptions.hidden, true);
  assert.equal(commands.some(c => c.cmd === 'connect-google'), false);
});

test('対象サービスの資格情報だけを送る。接続後も明示的に保存をオンにするまで無効', async () => {
  const { elements, commands, requests, data, hosts } = await loadOptions();
  elements.googleClientId.value = 'google';
  elements.freeeClientId.value = 'freee';
  elements.freeeClientSecret.value = 'secret';
  await elements.connectGoogle.onclick();
  const g = commands.find(c => c.cmd === 'connect-google');
  assert.equal(elements.googleSaveOptions.hidden, false);
  assert.equal(elements.freeeSaveOptions.hidden, true);
  assert.equal(g.clientId, 'google');
  assert.equal(g.secret, undefined);
  await elements.connectFreee.onclick();
  const f = commands.find(c => c.cmd === 'connect-freee');
  assert.equal(elements.freeeSaveOptions.hidden, false);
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
