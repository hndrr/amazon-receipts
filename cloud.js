// Google Drive と freee ファイルボックスへの送信。background.js から読み込む。
// 設定は chrome.storage.local（options.html で入力）、トークンも chrome.storage.local に置く。

const DEFAULTS = {
  localEnabled: true,
  localDirectory: 'downloads',
  driveEnabled: false,
  googleClientId: '',
  driveRoot: 'Amazon領収書',
  freeeEnabled: false,
  freeeClientId: '',
  freeeClientSecret: '',
  freeeCompanyId: '',
};

async function getSettings() {
  return { ...DEFAULTS, ...(await chrome.storage.local.get(Object.keys(DEFAULTS))) };
}

// 設定画面には接続の状態だけを返し、トークンやSecretを渡さない。
async function connectionStatus() {
  const { googleToken: google, freeeToken: freee } = await chrome.storage.local.get(['googleToken', 'freeeToken']);
  const usable = t => t?.accessToken && t.expiresAt > Date.now() + 60000;
  return {
    google: !google?.accessToken ? 'disconnected' : usable(google) ? 'connected' : 'needs-auth',
    freee: !freee?.accessToken && !freee?.refreshToken ? 'disconnected'
      : usable(freee) || freee?.refreshToken ? 'connected' : 'needs-auth',
  };
}

async function disconnectCloud(provider) {
  if (!['google', 'freee'].includes(provider)) throw new Error('不明な接続先です');
  await chrome.storage.local.remove(provider + 'Token');
}

// ファイル名 amazon_receipts_YYYY/YYYYMMDD_Amazon_<注文番号>_<金額>[_...].pdf から日付と金額を取り出す
function parseName(filename) {
  const name = filename.split('/').pop();
  const m = name.match(/^(\d{4})(\d{2})(\d{2})_Amazon_[^_]+_(\d+)/);
  return {
    name,
    year: m?.[1] || '',
    month: m?.[2] || '',
    date: m ? `${m[1]}-${m[2]}-${m[3]}` : '',
    amount: m ? Number(m[4]) : null,
    isInvoice: name.includes('_適格請求書'),
  };
}

// 注文合計とご請求額の違いで再送しないよう、拡張機能が付ける名前だけ金額を除いて比較する。
// prefix は注文日と注文番号、suffix は書類の種類と分割時の連番を含む。
function amazonPdfParts(name) {
  return name.match(/^(?<prefix>\d{8}_Amazon_(?:\d{3}|D01)-\d{7}-\d{7}_)\d+(?<suffix>(?:_注文詳細|_適格請求書(?:_[1-9]\d*)?)?\.pdf)$/)?.groups;
}

function matchesPdf(pdf, name) {
  const other = amazonPdfParts(name);
  return other?.prefix === pdf.prefix && other.suffix === pdf.suffix;
}

function b64ToBlob(b64, type = 'application/pdf') {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

// ---------- Google Drive ----------

async function googleToken(interactive) {
  const { googleToken: t } = await chrome.storage.local.get('googleToken');
  if (t && t.expiresAt > Date.now() + 60000) return t.accessToken;
  const { googleClientId } = await getSettings();
  if (!googleClientId) throw new Error('Google のクライアントIDが設定されていません');
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: googleClientId,
    response_type: 'token',
    redirect_uri: chrome.identity.getRedirectURL(),
    scope: 'https://www.googleapis.com/auth/drive.file',
    ...(interactive ? {} : { prompt: 'none' }),
  });
  let redirect;
  try {
    redirect = await chrome.identity.launchWebAuthFlow({ url: url.href, interactive });
  } catch (e) {
    if (!interactive) return googleToken(true);
    throw new Error(`Google に接続できませんでした（${e.message || e}）`);
  }
  const p = new URLSearchParams(new URL(redirect).hash.slice(1));
  if (!p.get('access_token')) {
    if (!interactive) return googleToken(true);
    throw new Error(`Google に接続できませんでした（${p.get('error') || '不明'}）`);
  }
  const accessToken = p.get('access_token');
  await chrome.storage.local.set({
    googleToken: { accessToken, expiresAt: Date.now() + Number(p.get('expires_in') || 3600) * 1000 },
  });
  return accessToken;
}

async function drive(path, init = {}, token) {
  const res = await fetch(`https://www.googleapis.com${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.headers || {}) },
  });
  if (!res.ok) throw new Error(`Google Drive ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

const q = s => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

async function driveFind(token, name, parent, folder) {
  const pdf = folder ? null : amazonPdfParts(name);
  const filters = [`'${parent}' in parents`, 'trashed = false',
    folder ? "mimeType = 'application/vnd.google-apps.folder'" : "mimeType != 'application/vnd.google-apps.folder'"];
  // 注文番号に含まれる記号の検索に依存せず、AmazonのPDFは月フォルダの一覧から照合する。
  if (!pdf) filters.unshift(`name = '${q(name)}'`);
  const params = new URLSearchParams({
    q: filters.join(' and '), fields: 'nextPageToken,incompleteSearch,files(id,name)', spaces: 'drive', pageSize: '1000',
  });
  for (;;) {
    const { files, nextPageToken, incompleteSearch } = await drive(`/drive/v3/files?${params}`, {}, token);
    const found = pdf ? files.find(file => matchesPdf(pdf, file.name)) : files[0];
    if (found) return found.id;
    if (incompleteSearch) throw new Error('Google Driveの一覧を取得できませんでした。もう一度保存してください');
    if (!nextPageToken) return null;
    params.set('pageToken', nextPageToken);
  }
}

async function driveFolder(token, name, parent) {
  const id = await driveFind(token, name, parent, true);
  if (id) return id;
  const r = await drive('/drive/v3/files?fields=id', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, parents: [parent], mimeType: 'application/vnd.google-apps.folder' }),
  }, token);
  return r.id;
}

// 同時に保存しても、フォルダやファイルの確認と作成が重ならないよう1件ずつ送る
function serial() {
  let tail = Promise.resolve();
  return fn => {
    const run = tail.then(fn);
    tail = run.catch(() => {});
    return run;
  };
}
const driveQueue = serial();
const freeeQueue = serial();

function uploadToDrive(blob, filename) {
  return driveQueue(() => uploadToDriveNow(blob, filename));
}

async function uploadToDriveNow(blob, filename) {
  const s = await getSettings();
  const info = parseName(filename);
  const token = await googleToken(false);
  let parent = await driveFolder(token, s.driveRoot || DEFAULTS.driveRoot, 'root');
  if (info.year) parent = await driveFolder(token, info.year, parent);
  if (info.month) parent = await driveFolder(token, info.month, parent);
  if (await driveFind(token, info.name, parent, false)) return 'skip';
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify({ name: info.name, parents: [parent] })], { type: 'application/json' }));
  form.append('file', blob, info.name);
  await drive('/upload/drive/v3/files?uploadType=multipart&fields=id', { method: 'POST', body: form }, token);
  return 'ok';
}

// ---------- freee ----------

const FREEE_AUTH = 'https://accounts.secure.freee.co.jp/public_api/authorize';
const FREEE_TOKEN = 'https://accounts.secure.freee.co.jp/public_api/token';

function randomString(n = 48) {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256b64url(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return btoa(String.fromCharCode(...new Uint8Array(d))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function freeeTokenRequest(params) {
  const { freeeClientId, freeeClientSecret } = await getSettings();
  const res = await fetch(FREEE_TOKEN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: freeeClientId,
      client_secret: freeeClientSecret,
      redirect_uri: chrome.identity.getRedirectURL(),
      ...params,
    }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) throw new Error(`freee の認証に失敗しました（${j.error_description || j.error || res.status}）`);
  const t = {
    accessToken: j.access_token,
    refreshToken: j.refresh_token,
    expiresAt: Date.now() + Number(j.expires_in || 21600) * 1000,
  };
  await chrome.storage.local.set({ freeeToken: t });
  return t.accessToken;
}

async function connectFreee() {
  const { freeeClientId, freeeClientSecret } = await getSettings();
  if (!freeeClientId || !freeeClientSecret) throw new Error('freee のClient IDとClient Secretを入れてください');
  const state = randomString(16);
  const verifier = randomString(48);
  const url = new URL(FREEE_AUTH);
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: freeeClientId,
    redirect_uri: chrome.identity.getRedirectURL(),
    state,
    code_challenge: await sha256b64url(verifier),
    code_challenge_method: 'S256',
  });
  const redirect = await chrome.identity.launchWebAuthFlow({ url: url.href, interactive: true });
  const p = new URL(redirect).searchParams;
  if (p.get('state') !== state) throw new Error('freee からの応答が正しくありません');
  if (!p.get('code')) throw new Error(`freee に接続できませんでした（${p.get('error') || '不明'}）`);
  await freeeTokenRequest({ grant_type: 'authorization_code', code: p.get('code'), code_verifier: verifier });
}

async function freeeToken() {
  const { freeeToken: t } = await chrome.storage.local.get('freeeToken');
  if (!t) throw new Error('freee に接続されていません（設定画面から接続してください）');
  if (t.expiresAt > Date.now() + 60000) return t.accessToken;
  return freeeTokenRequest({ grant_type: 'refresh_token', refresh_token: t.refreshToken });
}

async function freeeApi(path, init = {}) {
  const token = await freeeToken();
  const res = await fetch(`https://api.freee.co.jp${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.headers || {}) },
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = j.errors?.flatMap(e => e.messages || []).join(' ') || j.message || res.status;
    throw new Error(`freee ${res.status}: ${msg}`);
  }
  return j;
}

async function freeeCompanies() {
  const j = await freeeApi('/api/1/companies');
  return (j.companies || []).map(c => ({ id: c.id, name: c.display_name || c.name || String(c.id) }));
}

function uploadToFreee(blob, filename, meta = {}) {
  return freeeQueue(() => uploadToFreeeNow(blob, filename, meta));
}

async function uploadToFreeeNow(blob, filename, meta) {
  const s = await getSettings();
  if (!s.freeeCompanyId) throw new Error('freee の事業所が選ばれていません');
  const info = parseName(filename);
  const companyPrefix = `${s.freeeCompanyId}/`;
  const key = companyPrefix + info.name;
  const { freeeSent = {} } = await chrome.storage.local.get('freeeSent');
  if (freeeSent[key]) return 'skip';
  const pdf = amazonPdfParts(info.name);
  if (pdf) {
    const prefix = companyPrefix + pdf.prefix;
    for (const sent of Object.keys(freeeSent)) {
      if (!sent.startsWith(prefix) || !freeeSent[sent]) continue;
      if (matchesPdf(pdf, sent.slice(companyPrefix.length))) return 'skip';
    }
  }
  const form = new FormData();
  form.append('company_id', String(s.freeeCompanyId));
  form.append('receipt', blob, info.name);
  form.append('description', info.name.replace(/\.pdf$/, ''));
  form.append('receipt_metadatum_partner_name', 'Amazon');
  // ファイル名の日付は注文日。請求書の発行日とは違うことがあるので、請求書では送らない
  if (info.date && !info.isInvoice) form.append('receipt_metadatum_issue_date', info.date);
  // 1注文に請求書が複数あると、ファイル名の金額は注文全体の額なので送らない
  if (info.amount != null && !meta.noAmount) form.append('receipt_metadatum_amount', String(info.amount));
  form.append('document_type', info.isInvoice ? 'invoice' : 'receipt');
  const j = await freeeApi('/api/1/receipts', { method: 'POST', body: form });
  const { freeeSent: latest = {} } = await chrome.storage.local.get('freeeSent');
  latest[key] = j.receipt?.id || true;
  await chrome.storage.local.set({ freeeSent: latest });
  return 'ok';
}

// Amazon から取り直した中身が PDF か確かめる。サインイン画面などの HTML は送らない。
async function pdfFrom(res) {
  if (!res.ok) throw new Error(`取得 ${res.status}`);
  if (/\/ap\/signin/.test(res.url || '')) throw new Error('Amazon のサインインが必要です');
  const blob = await res.blob();
  const head = new Uint8Array(await blob.slice(0, 5).arrayBuffer());
  if (String.fromCharCode(...head) !== '%PDF-') throw new Error('PDF ではない内容が返ってきました（サインインが切れているかもしれません）');
  return blob.type === 'application/pdf' ? blob : new Blob([blob], { type: 'application/pdf' });
}

// 設定で有効にした送り先（Drive・freee）へ送る。入れた先と失敗を返す。
async function sendToCloud(blob, filename, meta = {}) {
  const s = await getSettings();
  const saved = [], errors = [];
  if (s.driveEnabled) {
    try { await uploadToDrive(blob, filename); saved.push('Google Drive'); } catch (e) { errors.push(`Drive: ${e.message || e}`); }
  }
  if (s.freeeEnabled) {
    try { await uploadToFreee(blob, filename, meta); saved.push('freee'); } catch (e) { errors.push(`freee: ${e.message || e}`); }
  }
  return { saved, errors };
}

// ダウンロードフォルダに保存しない設定のときは、どこかに入らなければ失敗にする
function cloudResult(local, cloud) {
  const saved = [...(local ? [typeof local === 'string' ? local : 'ダウンロード'] : []), ...cloud.saved];
  if (!saved.length) return { ok: false, error: cloud.errors.join(' / ') || '保存先がありません（設定画面で選んでください）' };
  return { ok: true, saved, warns: cloud.errors };
}
