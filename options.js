const $ = id => document.getElementById(id);
const FIELDS = ['localEnabled', 'localDirectory', 'driveEnabled', 'googleClientId', 'driveRoot', 'freeeEnabled', 'freeeClientId', 'freeeClientSecret', 'freeeCompanyId'];
const DEFAULTS = { localEnabled: true, localDirectory: 'downloads', driveRoot: 'Amazon領収書' };
let selectedFolder;
let connections = { google: 'disconnected', freee: 'disconnected' };
let connecting = '';
const msg = (text, error = false) => {
  $('msg').textContent = text;
  $('msg').dataset.error = String(error);
};
const call = async cmd => {
  const r = await chrome.runtime.sendMessage({ cmd });
  if (!r?.ok) throw new Error(r?.error || '不明なエラー');
  return r.data;
};

function renderConnections() {
  for (const [provider, name] of [['google', 'Google'], ['freee', 'freee']]) {
    const state = connections[provider];
    const busy = connecting === provider;
    const badge = $(provider + 'Status');
    badge.textContent = busy ? '接続中…' : { connected: '接続済み', 'needs-auth': '認証の更新が必要', disconnected: '未接続' }[state];
    badge.dataset.state = busy ? 'connecting' : state;
    const connect = $(provider === 'google' ? 'connectGoogle' : 'connectFreee');
    connect.textContent = name + (state === 'disconnected' ? ' に接続' : ' に再接続');
    connect.disabled = !!connecting;
    const disconnect = $(provider === 'google' ? 'disconnectGoogle' : 'disconnectFreee');
    disconnect.hidden = state === 'disconnected';
    disconnect.disabled = !!connecting;
    $(provider + 'ConnectionNote').textContent = state === 'needs-auth'
      ? '再接続して認証を更新してください。'
      : state === 'connected' ? ''
      : 'この保存先を使うには、接続設定を入力して接続してください。';
  }
  $('save').disabled = !!connecting;
}

async function refreshConnections() {
  connections = await call('connection-status');
  renderConnections();
}

async function load() {
  for (const el of document.querySelectorAll('[data-redirect]')) el.textContent = chrome.identity.getRedirectURL();
  const s = { ...DEFAULTS, ...(await chrome.storage.local.get(FIELDS)) };
  for (const k of FIELDS) {
    const el = $(k);
    if (el.type === 'checkbox') el.checked = !!s[k];
    else if (k !== 'freeeCompanyId') el.value = s[k] || '';
  }
  if (s.freeeCompanyId) {
    $('freeeCompanyId').replaceChildren(new Option('事業所ID ' + s.freeeCompanyId, s.freeeCompanyId, true, true));
  }
  $('googleCredentials').open = !s.googleClientId;
  $('freeeCredentials').open = !s.freeeClientId || !s.freeeClientSecret;
  selectedFolder = await localFolderHandle();
  renderLocalFolder();
  await refreshConnections();
  if (connections.freee === 'connected') {
    try { await loadCompanies(); }
    catch (e) { msg('事業所一覧を取得できませんでした。' + e.message, true); }
  }
}

async function save() {
  const v = {};
  for (const k of FIELDS) {
    const el = $(k);
    v[k] = el.type === 'checkbox' ? el.checked : el.value.trim();
  }
  if (!v.localEnabled && !v.driveEnabled && !v.freeeEnabled) throw new Error('保存先を1つ以上選んでください');
  if (v.localDirectory === 'selected') {
    if (!selectedFolder || v.localEnabled && await selectedFolder.queryPermission({ mode: 'readwrite' }) !== 'granted') {
      throw new Error('親フォルダを選び直して、アクセスを許可してください');
    }
    await localFolderHandle(selectedFolder);
  } else await localFolderHandle(null);
  await chrome.storage.local.set(v);
}

function renderLocalFolder() {
  const custom = $('localDirectory').value === 'selected';
  $('localFolderName').textContent = custom ? selectedFolder?.name || 'フォルダを選び直してください' : 'Chromeのダウンロード先';
  $('resetLocalFolder').hidden = !custom;
  $('chooseLocalFolder').disabled = typeof window.showDirectoryPicker !== 'function';
  $('localFolderNote').textContent = typeof window.showDirectoryPicker !== 'function'
    ? 'このChromeではフォルダ選択が使えません。標準の保存先を選んでください。' : '';
}

$('chooseLocalFolder').onclick = async () => {
  try {
    selectedFolder = await window.showDirectoryPicker({ id: 'amazon-receipts-parent', mode: 'readwrite', startIn: selectedFolder || 'documents' });
    $('localDirectory').value = 'selected';
    renderLocalFolder();
    msg('親フォルダを選びました。「設定を保存」で反映します。');
  } catch (e) { if (e.name !== 'AbortError') msg('フォルダを選べませんでした。' + e.message, true); }
};
$('resetLocalFolder').onclick = () => {
  $('localDirectory').value = 'downloads';
  selectedFolder = undefined;
  renderLocalFolder();
  msg('標準の保存先を選びました。「設定を保存」で反映します。');
};

async function loadCompanies() {
  const list = await call('freee-companies');
  const sel = $('freeeCompanyId');
  const current = sel.value;
  sel.replaceChildren(new Option('事業所を選択してください', ''));
  for (const c of list) sel.append(new Option(c.name + '（' + c.id + '）', c.id, false, String(c.id) === current));
  if (list.length === 1) sel.value = String(list[0].id);
}

async function connect(provider) {
  if (connecting) return;
  connecting = provider;
  renderConnections();
  msg('');
  try {
    await save();
    await call('connect-' + provider);
    if (provider === 'freee') {
      await loadCompanies();
      await save();
      msg('freee に接続しました。保存する事業所を確認してください。');
    } else {
      msg('Google に接続しました。');
    }
  } catch (e) { msg(e.message, true); }
  finally {
    connecting = '';
    try { await refreshConnections(); } catch (e) { msg(e.message, true); }
  }
}

async function disconnect(provider) {
  if (connecting) return;
  try {
    await call('disconnect-' + provider);
    await refreshConnections();
    msg((provider === 'google' ? 'Google Drive' : 'freee') + 'の接続を、この拡張機能から解除しました。');
  } catch (e) { msg(e.message, true); }
}

$('settingsForm').onsubmit = async e => {
  e.preventDefault();
  try { await save(); msg('設定を保存しました。'); }
  catch (e) { msg(e.message, true); }
};
$('connectGoogle').onclick = () => connect('google');
$('connectFreee').onclick = () => connect('freee');
$('disconnectGoogle').onclick = () => disconnect('google');
$('disconnectFreee').onclick = () => disconnect('freee');
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.googleToken || changes.freeeToken)) {
    refreshConnections().catch(e => msg(e.message, true));
  }
});
window.addEventListener('focus', () => refreshConnections().catch(e => msg(e.message, true)));
load().catch(e => msg(e.message, true));
