// サービスワーカーが起動するたびにアクセス制限と移行を確認する。
function initialize() {
  vaultReady().catch(() => console.warn('クラウド設定を初期化できません。保存先の設定を確認してください。'));
}
chrome.runtime.onInstalled.addListener(initialize);
chrome.runtime.onStartup.addListener(initialize);
initialize();

chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());

function orderPage(sender) {
  if (sender.tab?.id == null || sender.frameId !== 0) return false;
  try {
    const url = new URL(sender.url);
    return url.origin === 'https://www.amazon.co.jp' &&
      /^\/(?:your-orders\/orders|gp\/(?:your-account|css)\/order-history)(?:\/|$)/.test(url.pathname);
  } catch { return false; }
}

async function fromOrders(msg, sender) {
  if (msg.cmd === 'open-options') {
    await chrome.runtime.openOptionsPage();
    return { ok: true };
  }
  localPathParts(msg.filename);
  if (msg.cmd === 'download' && new URL(msg.url).origin !== 'https://www.amazon.co.jp') throw new Error('amazon.co.jp以外のURL');
  // 印刷やダウンロードを開始する前の送信先を固定する。
  const settings = await getSettings();
  const plan = await cloudPlan(settings);
  if (msg.cmd === 'download') return savePdf(msg, settings, plan);
  const target = { tabId: sender.tab.id };
  await chrome.debugger.attach(target, '1.3');
  let pdf;
  try {
    pdf = await chrome.debugger.sendCommand(target, 'Page.printToPDF', {
      printBackground: true, preferCSSPageSize: true,
    });
  } finally {
    await chrome.debugger.detach(target).catch(() => {});
  }
  return savePdf(msg, settings, plan, pdf.data);
}

async function fromOptions(msg) {
  switch (msg.cmd) {
    case 'connection-status': return connectionStatus();
    case 'save-settings': return lockBoth(() => saveSettings(msg.settings));
    case 'connect-google': return driveQueue(() => connectCloud('google', msg));
    case 'connect-freee': return freeeQueue(() => connectCloud('freee', msg));
    case 'disconnect-google': return driveQueue(() => disconnectCloud('google'));
    case 'disconnect-freee': return freeeQueue(() => disconnectCloud('freee'));
    case 'clear-history':
      return freeeQueue(async () => {
        await vaultReady();
        await chrome.storage.local.remove('sentHistory');
      });
    case 'reset-vault': return lockBoth(resetVault);
    default: throw new Error('不明な操作です。');
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || !msg) return;
  let work;
  if (sender.url?.split(/[?#]/)[0] === chrome.runtime.getURL('options.html') && sender.frameId === 0) {
    work = fromOptions(msg).then(data => ({ ok: true, data }));
  } else if (orderPage(sender) && ['open-options', 'pdf', 'download'].includes(msg.cmd)) {
    work = fromOrders(msg, sender);
  } else return;
  work.then(sendResponse, error => sendResponse({ ok: false, error: String(error.message || error) }));
  return true;
});

// PDFの取得に成功したら、端末への書き込みに失敗しても有効なクラウドへ送る。
async function savePdf(msg, settings, plan, printData) {
  const { localEnabled, localDirectory } = settings;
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
  const cloud = blob ? await sendToCloud(blob, msg.filename, meta, plan) : await sendDownloadedToCloud(msg.url, msg.filename, meta, plan);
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
async function sendDownloadedToCloud(url, filename, meta, plan) {
  if (plan.error) return { saved: [], errors: [plan.error] };
  if (plan.google === undefined && plan.freee === undefined) return { saved: [], errors: [] };
  try {
    const blob = await pdfFrom(await fetch(url, { credentials: 'include' }));
    return sendToCloud(blob, filename, meta, plan);
  } catch (e) {
    return { saved: [], errors: [`送信用の取得に失敗（${e.message || e}）`] };
  }
}
