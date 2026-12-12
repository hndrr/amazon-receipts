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
  if (s.localDirectory === 'selected') selectedFolder = await localFolderHandle().catch(() => undefined);
  await renderLocalFolder();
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
  if (v.freeeEnabled && !v.freeeCompanyId) {
    $('freeeCompanyId').focus();
    throw new Error('freeeに接続して「保存する事業所」を選んでください。');
  }
  if (v.localDirectory === 'selected') {
    if (v.localEnabled) await ensureLocalPermission();
    if (selectedFolder) await localFolderHandle(selectedFolder);
  } else await localFolderHandle(null);
  await chrome.storage.local.set(v);
}

async function renderLocalFolder() {
  const custom = $('localDirectory').value === 'selected';
  const folder = selectedFolder;
  const badge = $('localFolderStatus');
  const allow = $('allowLocalFolder');
  $('localFolderName').textContent = custom ? folder?.name || '未選択' : 'Chromeのダウンロード先';
  $('resetLocalFolder').hidden = !custom;
  const supported = typeof window.showDirectoryPicker === 'function';
  $('chooseLocalFolder').disabled = !supported;
  $('localFolderNote').textContent = !supported
    ? 'このChromeではフォルダ選択が使えません。標準の保存先を選んでください。' : '';
  badge.hidden = !custom;
  if (!custom) {
    allow.hidden = true;
    return;
  }
  const permission = await localFolderPermission(folder);
  if (folder !== selectedFolder) return;
  badge.dataset.state = permission === 'granted' ? 'connected' : 'needs-auth';
  badge.textContent = { granted: '書き込み許可済み', prompt: '許可が必要', denied: 'アクセス不可' }[permission];
  allow.hidden = permission !== 'prompt';
  if (permission === 'denied' && supported) $('localFolderNote').textContent = '「変更」から親フォルダを選び直してください。';
}

async function ensureLocalPermission() {
  const folder = selectedFolder;
  try {
    let permission = await localFolderPermission(folder);
    if (permission === 'prompt') permission = await folder.requestPermission({ mode: 'readwrite' });
    if (permission === 'denied') throw new Error('「変更」から親フォルダを選び直してください。');
    if (permission !== 'granted') throw new Error('親フォルダへの書き込みを許可してください。');
    if (folder !== selectedFolder) throw new Error('親フォルダが変更されました。設定を確認してください。');
  } finally {
    await renderLocalFolder();
  }
}

$('allowLocalFolder').onclick = async () => {
  try { await ensureLocalPermission(); msg('親フォルダに書き込めるようになりました。'); }
  catch (e) { msg(e.message, true); }
};
$('chooseLocalFolder').onclick = async () => {
  try {
    selectedFolder = await window.showDirectoryPicker({ id: 'amazon-receipts-parent', mode: 'readwrite', startIn: selectedFolder || 'documents' });
    $('localDirectory').value = 'selected';
    await renderLocalFolder();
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
  if (!current && list.length === 1) sel.value = String(list[0].id);
}

async function connect(provider) {
  if (connecting) return;
  connecting = provider;
  renderConnections();
  msg('');
  try {
    // 接続にはそのサービスの認証情報だけを反映する。保存先はフォーム送信時に確定する。
    const keys = provider === 'google' ? ['googleClientId'] : ['freeeClientId', 'freeeClientSecret'];
    await chrome.storage.local.set(Object.fromEntries(keys.map(key => [key, $(key).value.trim()])));
    await call('connect-' + provider);
    if (provider === 'freee') {
      await loadCompanies();
      msg('freee に接続しました。保存する事業所を確認し、「設定を保存」を押してください。');
    } else {
      msg('Google に接続しました。保存先の変更は「設定を保存」で反映します。');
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
window.addEventListener('focus', () => {
  renderLocalFolder();
  refreshConnections().catch(e => msg(e.message, true));
});
load().catch(e => msg(e.message, true));
