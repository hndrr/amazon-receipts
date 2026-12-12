// 拡張機能のサービスワーカーだけが認証情報を読み書きする。
// 鍵は構造化複製できる IndexedDB、暗号文は chrome.storage.local に置く。
const VAULT_FIELDS = ['googleAuth', 'freeeAuth', 'sentHistory'];
const OLD_FIELDS = ['googleClientId', 'freeeClientId', 'freeeClientSecret', 'freeeCompanyId',
  'googleToken', 'freeeToken', 'freeeSent'];
const VAULT_ERROR = '接続情報を復号できません。保存先の設定から接続情報をリセットし、再接続してください。';
const TRUSTED = { accessLevel: 'TRUSTED_CONTEXTS' };
const SESSION_TOKENS = ['googleToken', 'googleTokenAlt', 'freeeToken', 'freeeTokenAlt'];
const HISTORY_BACKUP = 'migrating-history';

function keyStore(operation) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('amazon-receipts-credentials', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('keys');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('keys', 'readwrite');
      const request = operation(tx.objectStore('keys'));
      tx.oncomplete = () => { db.close(); resolve(request.result); };
      tx.onabort = tx.onerror = () => { db.close(); reject(tx.error); };
    };
  });
}

let creatingKey;
async function installKey(create) {
  const key = await keyStore(store => store.get('aes'));
  if (key) return key;
  // 鍵を失ったときに古い暗号文を新しい鍵で上書きしない。
  if (!create) throw new Error(VAULT_ERROR);
  // 両サービスを初めて同時に接続しても、同じ鍵を使う。
  if (!creatingKey) {
    creatingKey = crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
      .then(async fresh => { await keyStore(store => store.add(fresh, 'aes')); return fresh; })
      .finally(() => { creatingKey = undefined; });
  }
  return creatingKey;
}

function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}

const fromBase64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const cipherParams = (name, iv, version) => ({
  name: 'AES-GCM', iv, additionalData: new TextEncoder().encode('amazon-receipts/v' + version + '/' + name),
});

function transformBytes(bytes, transform) {
  return new Response(new Blob([bytes]).stream().pipeThrough(transform)).arrayBuffer();
}

async function seal(name, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  let bytes = new TextEncoder().encode(JSON.stringify(value));
  // 大きな送信履歴は暗号化前に圧縮し、Base64化による容量増を抑える。
  const version = name === 'sentHistory' && bytes.length >= 65536 ? 2 : 1;
  if (version === 2) bytes = await transformBytes(bytes, new CompressionStream('gzip'));
  const ciphertext = await crypto.subtle.encrypt(cipherParams(name, iv, version), await installKey(false), bytes);
  return { version, iv: toBase64(iv), data: toBase64(new Uint8Array(ciphertext)) };
}

async function unseal(name, record) {
  try {
    const { version } = record;
    if (version !== 1 && !(version === 2 && name === 'sentHistory')) throw new Error();
    let bytes = await crypto.subtle.decrypt(cipherParams(name, fromBase64(record.iv), version),
      await installKey(false), fromBase64(record.data));
    if (version === 2) bytes = await transformBytes(bytes, new DecompressionStream('gzip'));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    await Promise.allSettled([
      chrome.storage.local.set({ driveEnabled: false, freeeEnabled: false }),
      chrome.storage.session.remove(SESSION_TOKENS),
    ]);
    throw new Error(VAULT_ERROR);
  }
}

async function restrictStorage() {
  await Promise.all([chrome.storage.local.setAccessLevel(TRUSTED), chrome.storage.session.setAccessLevel(TRUSTED)]);
}

async function releaseCloudPermissions() {
  await Promise.allSettled(Object.values(CLOUD_HOSTS).map(hosts => chrome.permissions.remove(hosts)));
}

async function verifyMigration(name, record, value) {
  if (JSON.stringify(await unseal(name, record)) !== JSON.stringify(value)) {
    throw new Error('旧設定の移行を検証できません。拡張機能を再読み込みしてください。');
  }
}

// 起動時と更新時の移行を一本化。中断した場合は残っている旧データから再実行する。
async function initializeVault() {
  await restrictStorage();
  const local = chrome.storage.local;
  const old = await local.get([...OLD_FIELDS, ...VAULT_FIELDS, 'cloudStorageVersion']);
  const legacy = OLD_FIELDS.some(k => k in old);
  if (!legacy) {
    if (!old.cloudStorageVersion) {
      // 旧版で一度も設定しなかった人にも、当時の必須ホスト権限が残り得る。
      if (!VAULT_FIELDS.some(k => k in old)) await releaseCloudPermissions();
      await local.set({ cloudStorageVersion: 1 });
    }
    return;
  }

  // 上限ぎりぎりでは true から false への書き換えさえ失敗し得る。未設定時は両方オフ。
  await local.remove(['driveEnabled', 'freeeEnabled']);
  await chrome.storage.session.remove(SESSION_TOKENS);
  await releaseCloudPermissions();
  const staged = old.freeeSent === null;
  await installKey(!staged && !VAULT_FIELDS.some(k => k in old));
  const migrate = {};
  if (old.googleClientId || old.googleToken) {
    migrate.googleAuth = { clientId: old.googleClientId || '', legacy: true };
  }
  if (old.freeeClientId || old.freeeClientSecret || old.freeeCompanyId || old.freeeToken) {
    migrate.freeeAuth = { clientId: old.freeeClientId || '', secret: old.freeeClientSecret || '', legacy: true };
  }
  if (staged) {
    // 最終検証後、一時退避を消した直後に停止していれば検証済みの本体を使う。
    const backup = await keyStore(store => store.get(HISTORY_BACKUP));
    migrate.sentHistory = await unseal('sentHistory', backup ?? old.sentHistory);
  } else if (old.freeeSent) migrate.sentHistory = old.freeeSent;
  const sealed = {};
  for (const [name, value] of Object.entries(migrate)) sealed[name] = await seal(name, value);
  const update = { ...sealed, cloudStorageVersion: 1, driveEnabled: false, freeeEnabled: false };
  try {
    await local.set(update);
  } catch (error) {
    if (!old.freeeSent || !/quota/i.test(error.message)) throw error;
    // 新旧を同時に収められない場合だけ、IndexedDBに暗号文を退避し、原本と照合する。
    await keyStore(store => store.put(sealed.sentHistory, HISTORY_BACKUP));
    await verifyMigration('sentHistory', await keyStore(store => store.get(HISTORY_BACKUP)), old.freeeSent);
    // null は退避済みの印。ここで停止しても次回は退避データから再開できる。
    await local.set({ freeeSent: null });
    await local.set(update);
  }
  const saved = await local.get(Object.keys(sealed));
  for (const [name, value] of Object.entries(migrate)) {
    await verifyMigration(name, saved[name], value);
  }
  if (sealed.sentHistory) await keyStore(store => store.delete(HISTORY_BACKUP));
  await local.remove(OLD_FIELDS);
}

let initializing;
function vaultReady() {
  if (!initializing) initializing = initializeVault().catch(e => { initializing = undefined; throw e; });
  return initializing;
}

async function readPrivate(name) {
  await vaultReady();
  const stored = await chrome.storage.local.get(name);
  return name in stored ? unseal(name, stored[name]) : undefined;
}

// 送信前に履歴を含めて検証し、一部が破損していたらどちらにも送らない。
async function readVault() {
  await vaultReady();
  const stored = await chrome.storage.local.get(VAULT_FIELDS);
  const entries = await Promise.all(Object.entries(stored).map(async ([k, v]) => [k, await unseal(k, v)]));
  return Object.fromEntries(entries);
}

async function writePrivate(name, value, settings = {}) {
  await vaultReady();
  const entries = await chrome.storage.local.get(VAULT_FIELDS);
  await installKey(!VAULT_FIELDS.some(k => k in entries));
  await chrome.storage.local.set({ ...settings, [name]: await seal(name, value) });
}

// 失われた鍵や壊れた暗号文を自動で破棄しない。設定画面で確認した場合に限る。
async function resetVault() {
  // 移行中断後に鍵が失われた場合も、利用者が明示的に選択したリセットは許可する。
  await vaultReady().catch(() => restrictStorage());
  await chrome.storage.local.set({ driveEnabled: false, freeeEnabled: false });
  await chrome.storage.session.remove(SESSION_TOKENS);
  await chrome.storage.local.remove([...VAULT_FIELDS, ...OLD_FIELDS]);
  await keyStore(store => store.delete(HISTORY_BACKUP));
  await keyStore(store => store.delete('aes'));
  await releaseCloudPermissions();
}
