const $ = id => document.getElementById(id);
const FIELDS = ['localEnabled', 'localDirectory', 'driveEnabled', 'driveRoot', 'freeeEnabled'];
const DEFAULTS = { localEnabled: true, localDirectory: 'downloads', driveRoot: 'Amazon領収書' };
const names = { google: 'Google', freee: 'freee' };
const manualRevoke = new Set();
const destination = provider => $(provider === 'google' ? 'driveEnabled' : 'freeeEnabled');
let selectedFolder;
let connections;
let busy = false;
const msg = (text, error = false) => {
  $('msg').textContent = text;
  $('msg').dataset.error = String(error);
};
const call = async (cmd, args = {}) => {
  const r = await chrome.runtime.sendMessage({ cmd, ...args });
  if (!r?.ok) throw new Error(r?.error || '不明なエラー');
  return r.data;
};

function displayNote(provider, text, error = false) {
  const el = $(provider + 'ConnectionNote');
  el.textContent = text;
  el.dataset.error = String(error);
}

function renderConnections() {
  for (const [provider, name] of Object.entries(names)) {
    const info = connections?.[provider];
    const state = info?.state || 'unavailable';
    const badge = $(provider + 'Status');
    badge.textContent = { connected: '連携済み', silent: '連携済み', 'needs-auth': '再接続が必要',
      disconnected: '未接続', unavailable: '利用不可' }[state];
    badge.dataset.state = state;
    $(provider + 'Destination').textContent = info?.destination || '';
    const suffix = provider === 'google' ? 'Google' : 'Freee';
    const connect = $('connect' + suffix);
    connect.textContent = name + (state === 'disconnected' ? ' に接続' : ' に再接続');
    connect.disabled = busy || !info;
    const disconnect = $('disconnect' + suffix);
    disconnect.hidden = !info || state === 'disconnected';
    disconnect.disabled = busy;
    const enabled = destination(provider);
    enabled.disabled = busy || !['connected', 'silent'].includes(state);
    if (!['connected', 'silent'].includes(state)) enabled.checked = false;
  }
  $('save').disabled = busy;
  $('clearHistory').disabled = busy || !connections?.hasHistory;
}

async function refreshConnections() {
  try {
    const next = await call('connection-status');
    for (const provider of Object.keys(names)) {
      const info = next[provider];
      if (connections && connections[provider].binding !== info.binding) destination(provider).checked = false;
      $(provider + 'Credentials').open = !info.configured;
      $(provider + 'Manual').hidden = !info.legacy && !manualRevoke.has(provider);
      $(provider + 'ClientId').placeholder = info.configured ? '登録済み（変更時のみ入力）' : '';
      if (provider === 'freee') $('freeeClientSecret').placeholder = info.configured ? '登録済み（変更時のみ入力）' : '';
      displayNote(provider, info.state === 'needs-auth' ? '接続設定を確認して再接続してください。' : '');
    }
    connections = next;
    $('recovery').hidden = true;
  } catch (e) {
    connections = null;
    $('recoveryText').textContent = e.message;
    $('recovery').hidden = false;
    $('googleManual').hidden = $('freeeManual').hidden = false;
  }
  renderConnections();
}

async function load() {
  for (const el of document.querySelectorAll('[data-redirect]')) el.textContent = chrome.identity.getRedirectURL();
  await refreshConnections();
  const s = { ...DEFAULTS, ...(await chrome.storage.local.get(FIELDS)) };
  for (const k of FIELDS) {
    const el = $(k);
    if (el.type === 'checkbox') el.checked = !!s[k] && !el.disabled;
    else el.value = s[k] || '';
  }
  if (s.localDirectory === 'selected') selectedFolder = await localFolderHandle().catch(() => undefined);
  await renderLocalFolder();
}

async function save() {
  const v = {};
  for (const k of FIELDS) {
    const el = $(k);
    v[k] = el.type === 'checkbox' ? el.checked : el.value.trim();
  }
  if (!v.localEnabled && !v.driveEnabled && !v.freeeEnabled) throw new Error('保存先を1つ以上選んでください');
  const settings = { ...v, googleBinding: connections?.google.binding, freeeBinding: connections?.freee.binding };
  const folder = v.localDirectory === 'selected' ? selectedFolder : null;
  if (v.localDirectory === 'selected' && v.localEnabled) await ensureLocalPermission();
  // 別の設定タブの保存を巻き戻さないよう、退避から復元までを直列化する。
  await navigator.locks.request('amazon-receipts-settings', async () => {
    const previous = await localFolderHandle();
    if (folder !== undefined) await localFolderHandle(folder);
    try {
      await call('save-settings', { settings });
    } catch (error) {
      if (folder !== undefined) await localFolderHandle(previous ?? null);
      throw error;
    }
  });
}

async function renderLocalFolder() {
  $('localSettings').hidden = !$('localEnabled').checked;
  if ($('localSettings').hidden) {
    $('changeFolder').open = false;
    return;
  }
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

$('localEnabled').onchange = renderLocalFolder;
$('allowLocalFolder').onclick = async () => {
  try { await ensureLocalPermission(); msg('親フォルダに書き込めるようになりました。'); }
  catch (e) { msg(e.message, true); }
};
$('chooseLocalFolder').onclick = async () => {
  try {
    selectedFolder = await window.showDirectoryPicker({ id: 'amazon-receipts-parent', mode: 'readwrite', startIn: selectedFolder || 'documents' });
    $('localDirectory').value = 'selected';
    $('changeFolder').open = false;
    await renderLocalFolder();
    msg('親フォルダを選びました。「設定を保存」で反映します。');
  } catch (e) { if (e.name !== 'AbortError') msg('フォルダを選べませんでした。' + e.message, true); }
};
$('resetLocalFolder').onclick = () => {
  $('localDirectory').value = 'downloads';
  $('changeFolder').open = false;
  selectedFolder = undefined;
  renderLocalFolder();
  msg('標準の保存先を選びました。「設定を保存」で反映します。');
};

async function connect(provider) {
  if (busy || !connections) return;
  if (!$(provider + 'Consent').checked) {
    displayNote(provider, '送信内容を確認して同意欄にチェックを入れてください。', true);
    return;
  }
  const clientId = $(provider + 'ClientId').value.trim();
  const secret = provider === 'freee' ? $('freeeClientSecret').value.trim() : undefined;
  if (!connections[provider].configured && (!clientId || (provider === 'freee' && !secret))) {
    displayNote(provider, '接続設定を入力してください。', true);
    return;
  }
  busy = true;
  renderConnections();
  displayNote(provider, '接続中…');
  msg('');
  try {
    // ユーザー操作から直接、選択したサービスのホストだけを要求する。
    if (!await chrome.permissions.request(CLOUD_HOSTS[provider])) throw new Error('通信の許可が必要です。接続していません。');
    await call('connect-' + provider, { clientId, secret, consent: true });
    manualRevoke.delete(provider);
    $(provider + 'ClientId').value = '';
    $(provider + 'Consent').checked = false;
    await refreshConnections();
    displayNote(provider, '送信先を確認し、保存をオンにして「設定を保存」を押してください。');
  } catch (e) { displayNote(provider, e.message, true); }
  finally {
    if (provider === 'freee') $('freeeClientSecret').value = '';
    busy = false;
    renderConnections();
  }
}

async function disconnect(provider) {
  if (busy) return;
  const warning = provider === 'google'
    ? 'Google Driveとの接続を解除しますか？ 同じGoogle Cloudプロジェクトの他のアプリの認可も取り消される場合があります。'
    : 'freeeとの接続を解除しますか？ 送信履歴と送信済みのPDFは残ります。';
  if (!window.confirm(warning)) return;
  busy = true;
  renderConnections();
  try {
    const { revoked } = await call('disconnect-' + provider);
    if (!revoked) manualRevoke.add(provider);
    $(provider + 'ClientId').value = '';
    if (provider === 'freee') $('freeeClientSecret').value = '';
    $(provider + 'Consent').checked = false;
    await refreshConnections();
    displayNote(provider, revoked ? '端末の接続情報を削除し、トークンを無効にしました。'
      : '端末の接続情報を削除しました。トークンの失効を確認できません。下のリンクから連携を解除してください。', !revoked);
  } catch (e) { displayNote(provider, e.message, true); }
  finally { busy = false; renderConnections(); }
}

$('clearHistory').onclick = async () => {
  if (!window.confirm('すべての事業所の送信履歴を削除しますか？ 同じPDFを再送する場合があります。freeeのファイルは削除しません。')) return;
  try {
    await call('clear-history');
    await refreshConnections();
    msg('送信履歴を削除しました。');
  } catch (e) { msg(e.message, true); }
};
$('resetVault').onclick = async () => {
  if (!window.confirm('両サービスの端末内の接続情報と送信履歴を削除します。再送にご注意ください。各サービス側の連携は別途解除してください。')) return;
  try {
    await call('reset-vault');
    await refreshConnections();
    $('googleManual').hidden = $('freeeManual').hidden = false;
    msg('各サービス側でも連携を解除してから、接続情報を再入力してください。');
  } catch (e) { msg(e.message, true); }
};
$('settingsForm').onsubmit = async e => {
  e.preventDefault();
  if (busy) return;
  try { await save(); msg('保存しました。'); }
  catch (e) { msg(e.message, true); }
};
$('connectGoogle').onclick = () => connect('google');
$('connectFreee').onclick = () => connect('freee');
$('disconnectGoogle').onclick = () => disconnect('google');
$('disconnectFreee').onclick = () => disconnect('freee');
window.addEventListener('focus', async () => {
  await renderLocalFolder();
  if (busy || !connections) return;
  // 別タブで再認証が必要になった場合も、編集中の入力や保存先を上書きしない。
  const current = connections;
  try {
    const next = await call('connection-status');
    if (busy || current !== connections) return;
    for (const provider of Object.keys(names)) {
      const info = next[provider];
      if (info.binding !== current[provider].binding) destination(provider).checked = false;
      if (info.state !== current[provider].state) displayNote(provider, '');
    }
    connections = next;
    renderConnections();
  } catch (e) { msg(e.message, true); }
});
load().catch(e => msg(e.message, true));
