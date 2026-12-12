// 認証情報は auth.js / vault.js に集約。通常の設定に含めない。
const DEFAULTS = {
  localEnabled: true, localDirectory: 'downloads',
  driveEnabled: false, driveRoot: 'Amazon領収書', freeeEnabled: false,
};
const driveFolderName = name => name?.trim() || DEFAULTS.driveRoot;

async function getSettings() {
  const settings = await chrome.storage.local.get(Object.keys(DEFAULTS));
  return { ...DEFAULTS, ...settings };
}

async function saveSettings(input) {
  const settings = {
    localEnabled: !!input.localEnabled, localDirectory: input.localDirectory === 'selected' ? 'selected' : 'downloads',
    driveRoot: driveFolderName(input.driveRoot),
    driveEnabled: !!input.driveEnabled, freeeEnabled: !!input.freeeEnabled,
  };
  if (!settings.localEnabled && !settings.driveEnabled && !settings.freeeEnabled) throw new Error('保存先を選んでください。');
  for (const provider of ['google', 'freee']) {
    if (!settings[enabledKey(provider)]) continue;
    await requirePermission(provider);
    const auth = await readPrivate(provider + 'Auth');
    if (!auth?.binding || auth.needsAuth || auth.binding !== input[provider + 'Binding']) {
      throw new Error('接続先が変わりました。設定を開き直して送信先を確認してください。');
    }
  }
  await chrome.storage.local.set(settings);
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

async function drive(path, init = {}, token) {
  const res = await cloudFetch(`https://www.googleapis.com${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.headers || {}) },
  });
  if (!res.ok) {
    if (res.status === 401) await forgetRejectedToken('google', token);
    throw new Error('Google Drive ' + res.status + (res.status === 401 ? ' ' + reauth : ''));
  }
  return res.json().catch(() => { throw new Error('Google Driveの応答を読み取れません。'); });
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

function uploadToDrive(blob, filename, binding, driveRoot) {
  return driveQueue(async () => {
    const settings = await checkDestination('google', binding);
    const current = driveFolderName(settings.driveRoot);
    if (driveRoot !== undefined && current !== driveRoot) throw new Error('Driveのフォルダ名が変わりました。設定を確認してください。');
    return uploadToDriveNow(blob, filename, driveRoot ?? current);
  });
}

async function uploadToDriveNow(blob, filename, driveRoot) {
  const info = parseName(filename);
  const token = await googleToken();
  let parent = await driveFolder(token, driveRoot, 'root');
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

async function freeeApi(path, init, token) {
  const res = await cloudFetch(`https://api.freee.co.jp${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.headers || {}) },
  });
  if (!res.ok) {
    if (res.status === 401) await forgetRejectedToken('freee', token);
    throw new Error('freee ' + res.status + (res.status === 401 ? ' ' + reauth : ''));
  }
  return res;
}

function uploadToFreee(blob, filename, meta = {}, binding) {
  return freeeQueue(async () => {
    await checkDestination('freee', binding);
    return uploadToFreeeNow(blob, filename, meta);
  });
}

async function uploadToFreeeNow(blob, filename, meta) {
  const auth = await readPrivate('freeeAuth');
  if (!auth?.binding || !auth.companyId) throw new Error('freee の事業所が選ばれていません');
  const info = parseName(filename);
  const companyPrefix = `${auth.companyId}/`;
  const key = companyPrefix + info.name;
  const freeeSent = await readPrivate('sentHistory') || {};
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
  form.append('company_id', String(auth.companyId));
  form.append('receipt', blob, info.name);
  form.append('description', info.name.replace(/\.pdf$/, ''));
  form.append('receipt_metadatum_partner_name', 'Amazon');
  // ファイル名の日付は注文日。請求書の発行日とは違うことがあるので、請求書では送らない
  if (info.date && !info.isInvoice) form.append('receipt_metadatum_issue_date', info.date);
  // 1注文に請求書が複数あると、ファイル名の金額は注文全体の額なので送らない
  if (info.amount != null && !meta.noAmount) form.append('receipt_metadatum_amount', String(info.amount));
  form.append('document_type', info.isInvoice ? 'invoice' : 'receipt');
  const token = await freeeToken(auth.companyId);
  const response = await freeeApi('/api/1/receipts', { method: 'POST', body: form }, token);
  // 成功ステータスを受けた後で本文が途切れても、同じ証憑を再送しない。
  const j = await response.json().catch(() => null);
  freeeSent[key] = j?.receipt?.id || true;
  try {
    await writePrivate('sentHistory', freeeSent);
  } catch {
    await chrome.storage.local.set({ freeeEnabled: false });
    throw new Error('送信済みですが履歴を保存できませんでした。再送する前にfreeeを確認してください。');
  }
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

// 端末保存や他のアップロードを待つ間に、接続先が変わった場合は送信しない。
async function checkDestination(provider, binding) {
  const auth = await readPrivate(provider + 'Auth');
  const settings = await getSettings();
  if (!settings[enabledKey(provider)] || (binding !== undefined && (auth?.binding ?? null) !== binding)) {
    throw new Error('接続先が変わりました。設定を確認してください。');
  }
  return settings;
}

async function cloudPlan(settings) {
  if (!settings.driveEnabled && !settings.freeeEnabled) return {};
  try {
    const vault = await readVault();
    return {
      google: settings.driveEnabled ? vault.googleAuth?.binding ?? null : undefined,
      driveRoot: driveFolderName(settings.driveRoot),
      freee: settings.freeeEnabled ? vault.freeeAuth?.binding ?? null : undefined,
    };
  } catch (e) {
    return { error: e.message || VAULT_ERROR };
  }
}

// 設定で有効にした送り先（Drive・freee）へ送る。入れた先と失敗を返す。
async function sendToCloud(blob, filename, meta = {}, plan) {
  plan ??= await cloudPlan(await getSettings());
  const saved = [], errors = [];
  if (plan.error) return { saved, errors: [plan.error] };
  if (plan.google !== undefined) {
    try { await uploadToDrive(blob, filename, plan.google, plan.driveRoot); saved.push('Google Drive'); } catch (e) { errors.push(`Drive: ${e.message || e}`); }
  }
  if (plan.freee !== undefined) {
    try { await uploadToFreee(blob, filename, meta, plan.freee); saved.push('freee'); } catch (e) { errors.push(`freee: ${e.message || e}`); }
  }
  return { saved, errors };
}

// ダウンロードフォルダに保存しない設定のときは、どこかに入らなければ失敗にする
function cloudResult(local, cloud) {
  const saved = [...(local ? [typeof local === 'string' ? local : 'ダウンロード'] : []), ...cloud.saved];
  if (!saved.length) return { ok: false, error: cloud.errors.join(' / ') || '保存先がありません（設定画面で選んでください）' };
  return { ok: true, saved, warns: cloud.errors };
}
