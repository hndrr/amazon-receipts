importScripts('cloud.js');
importScripts('local-files.js');

// ツールバーの拡張アイコンと、Amazon上のパネルから設定を開く。
chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.cmd !== 'open-options' || !sender.tab) return;
  try { if (new URL(sender.url).origin !== 'https://www.amazon.co.jp') return; } catch { return; }
  chrome.runtime.openOptionsPage().then(
    () => sendResponse({ ok: true }),
    e => sendResponse({ ok: false, error: String(e.message || e) }),
  );
  return true;
});

// 開いている注文履歴タブ自身をPDFにして保存する（別タブは開かない）。
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.cmd !== 'pdf' || !sender.tab) return;
  const target = { tabId: sender.tab.id };
  (async () => {
    await chrome.debugger.attach(target, '1.3');
    let pdf;
    try {
      pdf = await chrome.debugger.sendCommand(target, 'Page.printToPDF', {
        printBackground: true, preferCSSPageSize: true,
      });
    } finally {
      await chrome.debugger.detach(target).catch(() => {});
    }
    return savePdf(msg, pdf.data);
  })().then(sendResponse, e => sendResponse({ ok: false, error: String(e.message || e) }));
  return true;
});

// Amazonが発行した明細書／適格請求書のPDFをそのまま保存する（ブラウザのログイン状態で取得）。
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.cmd !== 'download' || !sender.tab) return;
  let ok = false;
  try { ok = new URL(msg.url).origin === 'https://www.amazon.co.jp'; } catch {}
  if (!ok) { sendResponse({ ok: false, error: 'amazon.co.jp以外のURL' }); return; }
  savePdf(msg).then(sendResponse, e => sendResponse({ ok: false, error: String(e.message || e) }));
  return true;
});

// PDFの取得に成功したら、端末への書き込みに失敗しても有効なクラウドへ送る。
async function savePdf(msg, printData) {
  const { localEnabled, localDirectory } = await getSettings();
  const custom = localEnabled && localDirectory === 'selected';
  const meta = { noAmount: !!msg.noAmount };
  let blob;
  if (msg.cmd === 'pdf') blob = b64ToBlob(printData);
  else if (custom) blob = await pdfFrom(await fetch(msg.url, { credentials: 'include' }));

  let local = false;
  let localError;
  if (localEnabled) {
    try {
      if (custom) {
        await saveToLocalFolder(blob, msg.filename);
        local = '選択したフォルダ';
      } else {
        const url = msg.cmd === 'pdf' ? `data:application/pdf;base64,${printData}` : msg.url;
        const id = await chrome.downloads.download({ url, filename: msg.filename, conflictAction: 'overwrite' });
        await waitForDownload(id);
        local = 'ダウンロード';
      }
    } catch (e) {
      localError = `端末: ${e.message || e}`;
    }
  }
  const cloud = blob ? await sendToCloud(blob, msg.filename, meta) : await sendDownloadedToCloud(msg.url, msg.filename, meta);
  if (localError) cloud.errors.unshift(localError);
  return cloudResult(local, cloud);
}

// download() は開始しただけなので、保存し終わるか中断されるまで待つ。
function waitForDownload(id) {
  return new Promise((resolve, reject) => {
    const done = (fn, v) => { clearTimeout(timer); chrome.downloads.onChanged.removeListener(onChanged); fn(v); };
    const check = item => {
      if (item?.state === 'complete') done(resolve);
      else if (item?.state === 'interrupted') done(reject, new Error(`保存が中断されました（${item.error || '不明'}）`));
    };
    const onChanged = delta => {
      if (delta.id !== id) return;
      if (delta.state?.current === 'complete') done(resolve);
      else if (delta.state?.current === 'interrupted') done(reject, new Error(`保存が中断されました（${delta.error?.current || '不明'}）`));
    };
    const timer = setTimeout(() => done(reject, new Error('保存が2分以内に終わりませんでした')), 120000);
    chrome.downloads.onChanged.addListener(onChanged);
    // 登録前に終わっていた場合に備えて、今の状態も見る
    chrome.downloads.search({ id }).then(([item]) => check(item));
  });
}

// 明細書／適格請求書を同じURLから取得して Drive・freee へ送る。
async function sendDownloadedToCloud(url, filename, meta) {
  const { driveEnabled, freeeEnabled } = await getSettings();
  if (!driveEnabled && !freeeEnabled) return { saved: [], errors: [] };
  try {
    const blob = await pdfFrom(await fetch(url, { credentials: 'include' }));
    return sendToCloud(blob, filename, meta);
  } catch (e) {
    return { saved: [], errors: [`送信用の取得に失敗（${e.message || e}）`] };
  }
}

// 設定画面からの操作
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const actions = {
    'connect-google': async () => { await chrome.storage.local.remove('googleToken'); await googleToken(true); },
    'connect-freee': () => connectFreee(),
    'freee-companies': () => freeeCompanies(),
    'connection-status': () => connectionStatus(),
    'disconnect-google': () => disconnectCloud('google'),
    'disconnect-freee': () => disconnectCloud('freee'),
  };
  const fn = actions[msg.cmd];
  if (!fn || sender.url?.split(/[?#]/)[0] !== chrome.runtime.getURL('options.html')) return;
  fn().then(data => sendResponse({ ok: true, data }), e => sendResponse({ ok: false, error: String(e.message || e) }));
  return true;
});
