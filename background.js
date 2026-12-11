importScripts('cloud.js');

// 開いている注文履歴タブ自身をPDFにして保存する（別タブは開かない）。
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.cmd !== 'pdf' || !sender.tab) return;
  const target = { tabId: sender.tab.id };
  (async () => {
    let attached = false;
    try {
      await chrome.debugger.attach(target, '1.3');
      attached = true;
      const { data } = await chrome.debugger.sendCommand(target, 'Page.printToPDF', {
        printBackground: true, preferCSSPageSize: true,
      });
      await chrome.downloads.download({
        url: `data:application/pdf;base64,${data}`,
        filename: msg.filename,
        conflictAction: 'overwrite',
      });
      if (attached) { await chrome.debugger.detach(target).catch(() => {}); attached = false; }
      sendResponse({ ok: true, warns: await sendToCloud(b64ToBlob(data), msg.filename) });
    } catch (e) {
      sendResponse({ ok: false, error: String(e.message || e) });
    } finally {
      if (attached) await chrome.debugger.detach(target).catch(() => {});
    }
  })();
  return true;
});

// Amazonが発行した明細書／適格請求書のPDFをそのままダウンロードする（ブラウザのログイン状態で取得）。
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.cmd !== 'download' || !sender.tab) return;
  let ok = false;
  try { ok = new URL(msg.url).origin === 'https://www.amazon.co.jp'; } catch {}
  if (!ok) { sendResponse({ ok: false, error: 'amazon.co.jp以外のURL' }); return; }
  chrome.downloads.download({ url: msg.url, filename: msg.filename, conflictAction: 'overwrite' })
    .then(waitForDownload)
    .then(async () => sendResponse({ ok: true, warns: await sendDownloadedToCloud(msg.url, msg.filename) }),
      e => sendResponse({ ok: false, error: String(e.message || e) }));
  return true;
});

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

// ダウンロードした明細書／適格請求書を、同じURLからもう一度取得して送る。
async function sendDownloadedToCloud(url, filename) {
  const { driveEnabled, freeeEnabled } = await getSettings();
  if (!driveEnabled && !freeeEnabled) return [];
  try {
    const res = await fetch(url, { credentials: 'include' });
    if (!res.ok) throw new Error(`取得 ${res.status}`);
    return sendToCloud(await res.blob(), filename);
  } catch (e) {
    return [`送信用の取得に失敗（${e.message || e}）`];
  }
}

// 設定画面からの操作
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const actions = {
    'connect-google': async () => { await chrome.storage.local.remove('googleToken'); await googleToken(true); },
    'connect-freee': () => connectFreee(),
    'freee-companies': () => freeeCompanies(),
    'disconnect': () => chrome.storage.local.remove(['googleToken', 'freeeToken']),
  };
  const fn = actions[msg.cmd];
  if (!fn || !sender.url?.startsWith(chrome.runtime.getURL('options.html'))) return;
  fn().then(data => sendResponse({ ok: true, data }), e => sendResponse({ ok: false, error: String(e.message || e) }));
  return true;
});
