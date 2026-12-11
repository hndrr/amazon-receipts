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
      sendResponse({ ok: true });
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
    .then(() => sendResponse({ ok: true }), e => sendResponse({ ok: false, error: String(e.message || e) }));
  return true;
});
