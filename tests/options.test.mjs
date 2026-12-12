import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { loadCloud } from './load-cloud.mjs';

const html = readFileSync(new URL('../options.html', import.meta.url), 'utf8');
const localFiles = readFileSync(new URL('../local-files.js', import.meta.url), 'utf8');
const script = readFileSync(new URL('../options.js', import.meta.url), 'utf8');

async function loadOptions({ permission = 'prompt', settings = {}, companies = [] } = {}) {
  const { cloud, data } = loadCloud({ settings: { localDirectory: 'selected', ...settings } });
  const elements = {};
  for (const [tag, id] of html.matchAll(/<[^>]*\bid="([^"]+)"[^>]*>/g)) {
    elements[id] = { type: tag.includes('type="checkbox"') ? 'checkbox' : 'text', value: '', dataset: {} };
  }
  class Option {
    constructor(text, value, defaultSelected, selected) {
      this.value = String(value);
      this.selected = selected;
    }
  }
  Object.assign(elements.freeeCompanyId, {
    replaceChildren(option) { this.value = option.value; },
    append(option) { if (option.selected) this.value = option.value; },
    focus() {},
  });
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
  cloud.chrome.storage.onChanged = { addListener() {} };
  cloud.chrome.runtime = { async sendMessage({ cmd }) {
    commands.push(cmd);
    const state = { google: 'disconnected', freee: 'disconnected' };
    return { ok: true, data: cmd === 'freee-companies' ? companies : state };
  } };
  const context = vm.createContext({
    chrome: cloud.chrome, Option,
    window: { addEventListener() {}, showDirectoryPicker() {} },
    document: { getElementById: id => elements[id], querySelectorAll: () => [] },
  });
  vm.runInContext(localFiles, context);
  context.localFolderHandle = async () => folder;
  await vm.runInContext(script, context);
  const save = () => elements.settingsForm.onsubmit({ preventDefault() {} });
  return { elements, data, commands, requests, save };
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

test('接続時はフォルダの再許可を求めず、対象サービスの認証情報だけを保存する', async () => {
  const { elements, commands, requests, data } = await loadOptions();
  elements.googleClientId.value = 'google';
  elements.freeeClientId.value = 'freee';
  elements.driveEnabled.checked = true;
  await elements.connectGoogle.onclick();
  assert.ok(commands.includes('connect-google'));
  assert.equal(data.googleClientId, 'google');
  assert.equal(data.freeeClientId, undefined);
  await elements.connectFreee.onclick();
  assert.ok(commands.includes('connect-freee'));
  assert.equal(data.freeeClientId, 'freee');
  assert.equal(data.driveEnabled, undefined);
  assert.deepEqual(requests, []);
});

test('以前の事業所が候補にない場合は送信先を選ぶまで設定を保存しない', async () => {
  const { elements, data, save } = await loadOptions({
    settings: { freeeCompanyId: '1', freeeEnabled: true, localEnabled: false },
    companies: [{ id: 2, name: 'A' }, { id: 3, name: 'B' }],
  });
  await elements.connectFreee.onclick();
  assert.equal(elements.freeeCompanyId.value, '');
  await save();
  assert.match(elements.msg.textContent, /事業所/);
  assert.equal(data.freeeCompanyId, '1');
  elements.freeeCompanyId.value = '2';
  await save();
  assert.equal(data.freeeCompanyId, '2');
});
