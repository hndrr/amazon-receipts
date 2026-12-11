const $ = id => document.getElementById(id);
const FIELDS = ['localEnabled', 'driveEnabled', 'googleClientId', 'driveRoot', 'freeeEnabled', 'freeeClientId', 'freeeClientSecret', 'freeeCompanyId'];
const DEFAULTS = { localEnabled: true, driveRoot: 'Amazon領収書' };
const msg = t => { $('msg').textContent = t; };
const call = async cmd => {
  const r = await chrome.runtime.sendMessage({ cmd });
  if (!r?.ok) throw new Error(r?.error || '不明なエラー');
  return r.data;
};

async function load() {
  $('redirect').textContent = chrome.identity.getRedirectURL();
  const s = { ...DEFAULTS, ...(await chrome.storage.local.get(FIELDS)) };
  for (const k of FIELDS) {
    const el = $(k);
    if (el.type === 'checkbox') el.checked = !!s[k];
    else if (k !== 'freeeCompanyId') el.value = s[k] || '';
  }
  if (s.freeeCompanyId) {
    $('freeeCompanyId').innerHTML = '';
    $('freeeCompanyId').append(new Option(`事業所ID ${s.freeeCompanyId}`, s.freeeCompanyId, true, true));
  }
}

async function save() {
  const v = {};
  for (const k of FIELDS) {
    const el = $(k);
    v[k] = el.type === 'checkbox' ? el.checked : el.value.trim();
  }
  if (!v.localEnabled && !v.driveEnabled && !v.freeeEnabled) throw new Error('保存先を1つ以上選んでください');
  await chrome.storage.local.set(v);
}

async function loadCompanies() {
  const list = await call('freee-companies');
  const sel = $('freeeCompanyId');
  const cur = sel.value;
  sel.innerHTML = '';
  for (const c of list) sel.append(new Option(`${c.name}（${c.id}）`, c.id, false, String(c.id) === cur));
  if (list.length === 1) sel.value = String(list[0].id);
}

$('save').onclick = async () => { try { await save(); msg('保存しました'); } catch (e) { msg(e.message); } };
$('connectGoogle').onclick = async () => {
  try { await save(); await call('connect-google'); msg('Google に接続しました'); } catch (e) { msg(e.message); }
};
$('connectFreee').onclick = async () => {
  try {
    await save(); await call('connect-freee'); await loadCompanies(); await save();
    msg('freee に接続しました。事業所を確かめて「保存」を押してください');
  } catch (e) { msg(e.message); }
};
$('disconnect').onclick = async () => {
  try { await call('disconnect'); msg('接続を解除しました'); } catch (e) { msg(e.message); }
};

load();
