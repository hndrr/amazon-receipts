// フォルダのハンドルは構造化複製できる IndexedDB に保存する。絶対パスは扱わない。
function localFolderHandle(value) {
  const write = arguments.length > 0;
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('amazon-receipts-local', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('folders');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('folders', write ? 'readwrite' : 'readonly');
      const store = tx.objectStore('folders');
      const request = write ? value ? store.put(value, 'parent') : store.delete('parent') : store.get('parent');
      tx.oncomplete = () => { db.close(); resolve(write ? value : request.result); };
      tx.onabort = tx.onerror = () => { db.close(); reject(tx.error || request.error); };
    };
  });
}

function localPathParts(filename) {
  const parts = filename.split('/');
  if (parts.length !== 2 || !/^amazon_receipts_\d{4}$/.test(parts[0]) || !parts[1].endsWith('.pdf')
      || /[\\/<>:"|?*\x00-\x1f]/.test(parts[1]) || /[. ]$/.test(parts[1]) || parts[1].startsWith('.')
      || /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(parts[1])) {
    throw new Error('保存するファイル名が不正です');
  }
  return parts;
}

async function localFolderPermission(folder) {
  if (!folder) return 'denied';
  try { return await folder.queryPermission({ mode: 'readwrite' }); }
  catch { return 'denied'; }
}

let localWriteQueue = Promise.resolve();
function saveToLocalFolder(blob, filename) {
  const run = localWriteQueue.then(async () => {
    const [year, name] = localPathParts(filename);
    const parent = await localFolderHandle();
    const permission = await localFolderPermission(parent);
    if (permission === 'prompt') throw new Error('「保存先の設定」で親フォルダの「アクセスを許可」を押してください');
    if (permission !== 'granted') throw new Error('「保存先の設定」の「変更」から親フォルダを選び直してください');
    const folder = await parent.getDirectoryHandle(year, { create: true });
    const file = await folder.getFileHandle(name, { create: true });
    const stream = await file.createWritable();
    try { await stream.write(blob); await stream.close(); }
    catch (e) { await stream.abort().catch(() => {}); throw e; }
  });
  localWriteQueue = run.catch(() => {});
  return run;
}
