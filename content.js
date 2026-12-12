// Amazon領収書ツール：注文履歴ページの中で、注文を集めて絞り込み、領収書をまとめて表示・印刷・PDF保存する。
// 通信先は amazon.co.jp（このページと同じサイト）だけ。別タブは開かない。
(() => {
  if (window.top !== window || document.getElementById('arx-panel')) return;

  // ---------- 小物 ----------
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const h = (tag, attrs = {}, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null) el.append(kid);
    return el;
  };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  // 親フォルダは設定で変更できる。年ごとのサブフォルダは共通。
  const where = dest => dest.size
    ? `（${[...dest].map(d => (d === 'ダウンロード' ? 'Chromeのダウンロード先 / amazon_receipts_年' : d === '選択したフォルダ' ? '選択した親フォルダ / amazon_receipts_年' : d)).join('、')}）`
    : '';
  const yen = s => { const m = String(s || '').match(/[￥¥]\s*([\d,]+)/); return m ? +m[1].replace(/,/g, '') : null; };
  const ORDER_ID = /\b(?:\d{3}|D01)-\d{7}-\d{7}\b/g;
  const DATE = /(\d{4})年(\d{1,2})月(\d{1,2})日/;
  const ymd = m => `${m[1]}${m[2].padStart(2, '0')}${m[3].padStart(2, '0')}`;
  const text = el => (el?.innerText ?? el?.textContent ?? '').replace(/\s+/g, ' ').trim();

  async function getDoc(url) {
    const res = await fetch(url, { credentials: 'include' });
    const html = await res.text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    if (/\/ap\/signin/.test(res.url) || doc.querySelector('form[name="signIn"]')) throw new Error('サインインが必要です');
    return { doc, url: res.url };
  }

  // ---------- 注文一覧の読み取り ----------
  // クラス名に頼らず、「注文番号を1つだけ含む一番大きな要素」を1件の注文として扱う。
  function cardFor(node) {
    let el = node.parentElement, best = el;
    while (el && el !== el.ownerDocument.body) {
      const ids = new Set(el.textContent.match(ORDER_ID) || []);
      if (ids.size > 1) break;
      best = el;
      el = el.parentElement;
    }
    return best;
  }

  function parseOrders(doc) {
    const found = new Map();
    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    for (let n; (n = walker.nextNode());) {
      for (const id of n.nodeValue.match(ORDER_ID) || []) {
        if (found.has(id)) continue;
        const card = cardFor(n);
        const t = card.textContent.replace(/\s+/g, ' ');
        const d = t.match(DATE);
        if (!d) continue;
        const total = yen((t.match(/合計\s*[￥¥]\s*[\d,]+/) || [])[0]);
        const label = $$('*', card).find(e => e.children.length === 0 && e.textContent.trim() === 'お届け先');
        const dest = (text(label?.nextElementSibling) || text(label?.parentElement?.nextElementSibling)).slice(0, 30);
        const items = [...new Set($$('a[href*="/dp/"],a[href*="/gp/product/"]', card).map(text).filter(s => s.length > 1))];
        const receiptLink = $$('a', card).find(a => /領収書/.test(a.textContent))?.getAttribute('href') || '';
        // 「領収書等」を押すと出るメニュー（印刷可能な注文概要／明細書・適格請求書）の読み込み先
        const invoiceMenus = [...new Set([
          ...$$('[data-a-popover]', card).map(e => { try { return JSON.parse(e.getAttribute('data-a-popover')).url; } catch { return ''; } }),
          ...$$('a[href]', card).map(a => a.getAttribute('href')),
        ].filter(u => u && (/invoice/i.test(u) || INVOICE_PDF.test(u))))];
        found.set(id, {
          id, date: ymd(d), total, dest, items,
          digital: id.startsWith('D01') || /Kindle版|デジタル|Prime Video|Audible/.test(t),
          reservation: /予約/.test(t),
          receiptLink, invoiceMenus,
          search: `${id} ${t}`,
        });
      }
    }
    return [...found.values()];
  }

  function listUrl(period, start) {
    const u = new URL('/your-orders/orders', location.origin);
    u.searchParams.set('timeFilter', period);
    u.searchParams.set('startIndex', start);
    return u.href;
  }

  async function collect(period, onPage) {
    const all = new Map();
    for (let start = 0; start < 5000; start += 10) {
      if (state.cancel) throw new Error('中止しました');
      const { doc } = await getDoc(listUrl(period, start));
      const orders = parseOrders(doc);
      const before = all.size;
      orders.forEach(o => all.has(o.id) || all.set(o.id, o));
      const totalCount = +(doc.body.textContent.match(/(\d+)\s*件の注文/) || [])[1] || 0;
      onPage(all.size, totalCount);
      if (all.size === before || (totalCount && all.size >= totalCount)) break;
      await sleep(600);
    }
    return [...all.values()].sort((a, b) => b.date.localeCompare(a.date));
  }

  // ---------- 領収書の取得 ----------
  // 領収書は証拠として使うので、Amazonのページを削らずにそのまま見せる（スクリプトなど動かないものだけ外す）。
  // 注文詳細ページ（領収書が取れなかったときの代わり）は、ナビやおすすめを外して読みやすくする。
  function cleanReceipt(doc, isReceipt) {
    const root = doc.body;
    $$('script,noscript,iframe,link[rel="preload"]', root).forEach(e => e.remove());
    if (!isReceipt) {
      $$('#navbar,#nav-belt,#nav-main,#nav-subnav,header,#navFooter,footer,.nav-footer,#rhf,[id^="rhf"],[data-cel-widget*="recommend"]', root).forEach(e => e.remove());
      $$('h2,h3', root).filter(e => /閲覧履歴|おすすめ|こんな商品も/.test(e.textContent)).forEach(e => (e.closest('[class*="a-section"],[class*="a-box"],div') || e).remove());
    }
    $$('img[src^="/"],a[href^="/"]', root).forEach(e => {
      const attr = e.tagName === 'IMG' ? 'src' : 'href';
      e.setAttribute(attr, new URL(e.getAttribute(attr), location.origin).href);
    });
    return root.innerHTML;
  }

  // 領収書ページ自身のCSS。注文履歴ページに貼っても同じ見た目になるように持ってくる。
  function pageStyles(doc) {
    return $$('link[rel~="stylesheet"][href],style', doc).map(e => ({
      ...(e.tagName === 'STYLE'
        ? { text: e.textContent }
        : { href: new URL(e.getAttribute('href'), location.origin).href }),
      media: e.getAttribute('media') || '',
    }));
  }

  // 外部CSSは読み込みが終わるまで待てるように、読み込み結果（true/false）の Promise を返す
  function addStyles(view, styles) {
    let box = $('.arx-styles', view);
    if (!box) view.prepend(box = h('div', { class: 'arx-styles' }));
    const loads = [];
    for (const st of styles) {
      const key = `${st.media}|${st.href || st.text}`;
      if ([...box.children].some(e => e.dataset.key === key)) continue;
      const media = st.media ? { media: st.media } : {};
      const el = st.href ? h('link', { rel: 'stylesheet', href: st.href, ...media }) : h('style', media, st.text);
      el.dataset.key = key;
      if (st.href) {
        loads.push(Promise.race([
          new Promise(r => { el.onload = () => r(true); el.onerror = () => r(false); }),
          sleep(20000).then(() => false),
        ]));
      }
      box.append(el);
    }
    return loads;
  }

  async function fetchReceipt(o) {
    const tries = [
      `/gp/css/summary/print.html?orderID=${o.id}`,
      o.receiptLink,
      `/your-orders/order-details?orderID=${o.id}`,
    ].filter(Boolean);
    for (const [i, path] of tries.entries()) {
      try {
        const { doc } = await getDoc(new URL(path, location.origin).href);
        const t = doc.body.textContent.replace(/\s+/g, ' ');
        if (!t.includes(o.id)) continue;
        // 注文詳細ページにも「領収書等」リンクがあるので、それは数えない
        const isReceipt = /領収書(?!等)|請求書/.test(t.replace(/注文の詳細[\s\S]*$/, ''));
        if (!isReceipt && i < tries.length - 1) continue;
        const orderTotal = yen(t.match(/(?:この注文の合計|注文合計)\s*[:：]?\s*[￥¥]\s*[\d,]+/)?.[0]);
        return { html: cleanReceipt(doc, isReceipt), styles: pageStyles(doc), kind: isReceipt ? '領収書' : '注文詳細', orderTotal };
      } catch (e) {
        if (/サインイン/.test(e.message)) throw e;
      }
    }
    return { html: '<p style="color:#c00">取得できませんでした</p>', kind: '失敗', orderTotal: null };
  }

  // ---------- 明細書／適格請求書 ----------
  // 「領収書等」メニューの「明細書／適格請求書」は、Amazonが作ったPDF（/documents/download/…）へのリンク。
  // 分割発送などで1注文に複数あることがある。
  const INVOICE_PDF = /\/documents\/download\/|\/invoice\/download|\.pdf(?:[?#]|$)/i;
  const pdfUrls = hrefs => [...new Set(hrefs
    .filter(href => INVOICE_PDF.test(href))
    .map(href => new URL(href, location.origin))
    .filter(u => u.origin === location.origin && !/\/summary\/print\.html|order-details|your-orders\/orders/.test(u.pathname))
    .map(u => u.href))];
  function invoiceLinks(doc) {
    return pdfUrls($$('a[href]', doc).filter(a => !/リクエスト|依頼/.test(text(a))).map(a => a.getAttribute('href')));
  }

  async function fetchInvoiceLinks(o) {
    // 注文カードにPDFへの直リンクがあれば、それをそのまま使う
    const direct = pdfUrls(o.invoiceMenus || []);
    if (direct.length) return direct;
    const tries = [
      ...(o.invoiceMenus || []),
      `/your-orders/invoice/popover?orderId=${o.id}`,
      `/gp/shared-cs/ajax/invoice/invoice.html?orderId=${o.id}&relatedRequestId=&isADriveSubscription=&isBookingOrder=0`,
      `/your-orders/order-details?orderID=${o.id}`,
    ];
    for (const path of tries) {
      try {
        const { doc } = await getDoc(new URL(path, location.origin).href);
        const links = invoiceLinks(doc);
        if (links.length) return links;
      } catch (e) {
        if (/サインイン/.test(e.message)) throw e;
      }
    }
    return [];
  }

  async function saveInvoices() {
    const targets = selected();
    state.cancel = false; setBusy(true);
    let files = 0;
    const none = [], failed = [], warns = [], dest = new Set();
    try {
      for (const [i, o] of targets.entries()) {
        if (state.cancel) break;
        status.textContent = `請求書類を保存中… ${i + 1} / ${targets.length}`;
        progress(i + 1, targets.length);
        const links = await fetchInvoiceLinks(o);
        if (!links.length) none.push(o.id);
        for (const [n, url] of links.entries()) {
          const amount = o.billed ?? o.total ?? 0;
          const filename = `amazon_receipts_${o.date.slice(0, 4)}/${o.date}_Amazon_${o.id}_${amount}_請求書類${links.length > 1 ? `_${n + 1}` : ''}.pdf`;
          const res = await chrome.runtime.sendMessage({ cmd: 'download', url, filename });
          if (res?.ok) { files++; res.saved?.forEach(d => dest.add(d)); } else failed.push(`${o.id}（${res?.error || '不明'}）`);
          if (res?.warns?.length) warns.push(`${o.id}（${res.warns.join(' / ')}）`);
        }
        await sleep(500);
      }
      status.textContent = `請求書類を${files}件保存しました${where(dest)}`
        + (none.length ? `\n見つからなかった注文：${none.length}件（${none.slice(0, 5).join(', ')}${none.length > 5 ? ' ほか' : ''}）` : '')
        + (failed.length ? `\n保存できなかったもの：${failed.join(', ')}` : '')
        + (warns.length ? `\n一部の保存先で失敗：${warns.join(', ')}` : '');
    } catch (e) {
      status.textContent = `中断：${e.message}`;
    } finally {
      setBusy(false); updateButtons();
    }
  }

  // ---------- 画面 ----------
  const state = { orders: [], cancel: false, busy: false };
  const thisYear = new Date().getFullYear();

  // Chromeの自動入力（カード番号・有効期限の予測）とパスワードマネージャーの候補を出さない
  const noFill = name => ({ name: `arx-${name}`, autocomplete: 'off', 'data-lpignore': 'true', 'data-1p-ignore': 'true', 'data-bwignore': 'true', 'data-form-type': 'other' });
  const periodSel = h('select', noFill('period'),
    ...Array.from({ length: thisYear - 2009 }, (_, i) => h('option', { value: `year-${thisYear - i}` }, `${thisYear - i}年`)),
    h('option', { value: 'months-3' }, '過去3か月'));
  const monthSel = h('select', noFill('filter-month'), h('option', { value: '' }, '全月'), ...Array.from({ length: 12 }, (_, i) => h('option', { value: String(i + 1).padStart(2, '0') }, `${i + 1}月`)));
  const chk = (label, on = true) => { const c = h('input', { type: 'checkbox', checked: on }); return [c, h('label', {}, c, label)]; };
  const [cDig, lDig] = chk('デジタル');
  const [cNon, lNon] = chk('デジタル以外');
  const [cRes, lRes] = chk('予約分');
  const [cZero, lZero] = chk('合計¥0');
  const destSel = h('select', noFill('dest'), h('option', { value: '' }, 'お届け先：全て'));
  const kw = h('input', { type: 'text', ...noFill('query'), placeholder: 'キーワード・注文ID（空白区切りでAND）' });
  const [cExcl, lExcl] = chk('除外', false);
  const status = h('div', { id: 'arx-status' }, '期間を選んで「読み込み」を押してください');
  const bar = h('div');
  const list = h('div', { id: 'arx-list' });
  const btnLoad = h('button', { class: 'arx-primary', onclick: load }, '読み込み');
  const btnStop = h('button', { onclick: () => (state.cancel = true), disabled: true }, '中止');
  const btnAll = h('button', { onclick: () => toggleAll(true) }, '全選択');
  const btnNone = h('button', { onclick: () => toggleAll(false) }, '全解除');
  const btnShow = h('button', { class: 'arx-primary', onclick: showReceipts, disabled: true }, '領収書を表示');
  const btnInv = h('button', { onclick: () => saveInvoices(), disabled: true, title: '明細書・適格請求書などを保存' }, '請求書類PDF');
  const btnCsv = h('button', { onclick: csv, disabled: true }, 'CSV');
  const btnSettings = h('button', {
    type: 'button',
    onclick: async e => {
      e.stopPropagation();
      try {
        const res = await chrome.runtime.sendMessage({ cmd: 'open-options' });
        if (!res?.ok) throw new Error(res?.error || '設定を開けませんでした');
      } catch (e) { status.textContent = e.message; }
    },
  }, '保存先の設定');

  const panel = h('div', { id: 'arx-panel' },
    h('header', { onclick: e => !e.target.closest('button') && panel.classList.toggle('arx-min') }, h('span', {}, 'Amazon領収書ツール'), btnSettings),
    h('div', { class: 'arx-body' },
      h('div', { class: 'arx-row' }, periodSel, btnLoad, btnStop),
      h('div', { id: 'arx-progress' }, bar),
      status,
      h('div', { class: 'arx-row' }, monthSel, destSel),
      h('div', { class: 'arx-row' }, lDig, lNon, lRes, lZero),
      h('div', { class: 'arx-row' }, kw, lExcl),
      h('div', { class: 'arx-row' }, btnAll, btnNone),
      list,
      h('div', { class: 'arx-row' }, btnShow, btnInv, btnCsv)));
  document.body.append(panel);
  [monthSel, destSel, cDig, cNon, cRes, cZero, cExcl].forEach(e => e.addEventListener('change', render));
  kw.addEventListener('input', render);

  const progress = (done, total) => { bar.style.width = total ? `${Math.min(100, (100 * done) / total)}%` : '0'; };
  const setBusy = b => { state.busy = b; btnLoad.disabled = b; btnStop.disabled = !b; btnShow.disabled = btnInv.disabled = b || !visible().length; btnCsv.disabled = b || !state.orders.length; };

  async function load() {
    state.cancel = false; setBusy(true); list.textContent = '';
    try {
      state.orders = await collect(periodSel.value, (n, total) => {
        status.textContent = `注文を読み込み中… ${n}${total ? ` / ${total}` : ''}件`;
        progress(n, total);
      });
      const dests = [...new Set(state.orders.map(o => o.dest).filter(Boolean))];
      destSel.replaceChildren(h('option', { value: '' }, 'お届け先：全て'), ...dests.map(d => h('option', { value: d }, d)));
      state.orders.forEach(o => (o.checked = true));
      if (!state.orders.length) status.textContent = 'この期間の注文は見つかりませんでした';
    } catch (e) {
      status.textContent = `中断：${e.message}`;
    } finally {
      setBusy(false); render();
    }
  }

  function visible() {
    const words = kw.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return state.orders.filter(o => {
      if (monthSel.value && o.date.slice(4, 6) !== monthSel.value) return false;
      if (o.digital ? !cDig.checked : !cNon.checked) return false;
      if (o.reservation && !cRes.checked) return false;
      if (o.total === 0 && !cZero.checked) return false;
      if (destSel.value && o.dest !== destSel.value) return false;
      if (words.length) {
        const hit = words.every(w => o.search.toLowerCase().includes(w));
        if (hit === cExcl.checked) return false;
      }
      return true;
    });
  }

  function render() {
    const v = visible();
    const d = v.filter(o => o.digital).length;
    if (state.orders.length && !state.busy) status.textContent = `${state.orders.length}件中 ${v.length}件を表示（デジタル${d}・デジタル以外${v.length - d}）`;
    list.replaceChildren(...v.map(o => {
      const c = h('input', { type: 'checkbox', checked: o.checked, onchange: () => { o.checked = c.checked; updateButtons(); } });
      return h('label', {}, c, h('div', { class: 'arx-meta' },
        h('div', {}, `${o.date.slice(0, 4)}/${o.date.slice(4, 6)}/${o.date.slice(6)}　${o.total == null ? '-' : '¥' + o.total.toLocaleString()}　${o.digital ? 'デジタル' : ''}`),
        h('div', { class: 'arx-title' }, o.items.join(' / ') || o.id)));
    }));
    updateButtons();
  }
  const selected = () => visible().filter(o => o.checked);
  const updateButtons = () => { btnShow.disabled = btnInv.disabled = state.busy || !selected().length; btnCsv.disabled = state.busy || !state.orders.length; };
  function toggleAll(on) { visible().forEach(o => (o.checked = on)); render(); }

  // ---------- 領収書表示・印刷・PDF ----------
  async function showReceipts() {
    const targets = selected();
    state.cancel = false; setBusy(true);
    const view = h('div', { id: 'arx-view' });
    const btnPrint = h('button', { class: 'arx-primary', disabled: true, onclick: () => { document.body.classList.add('arx-printing'); print(); document.body.classList.remove('arx-printing'); } }, 'まとめて印刷');
    const btnPdf = h('button', { disabled: true, onclick: () => savePdfs(view, targets, btnPdf) }, '1件ずつPDF保存');
    const btnClose = h('button', { onclick: () => { state.cancel = true; view.remove(); setBusy(false); } }, '閉じる');
    view.append(h('div', { class: 'arx-close' }, btnPrint, ' ', btnPdf, ' ', btnClose));
    document.body.append(view);
    let done = 0;
    const cssLoads = [];
    const queue = [...targets];
    const worker = async () => {
      for (let o; (o = queue.shift());) {
        if (state.cancel) return;
        const box = h('div', { class: 'arx-receipt', 'data-id': o.id }, h('div', { class: 'arx-label' }, `${o.date}　${o.id}　読み込み中…`));
        view.append(box);
        try {
          const r = await fetchReceipt(o);
          o.kind = r.kind;
          if (!o.items.length) o.items = [];
          if (r.styles) cssLoads.push(...addStyles(view, r.styles));
          box.innerHTML = `<div class="arx-label"></div>${r.html}`;
          // ファイル名とCSVは従来どおり、最初に読めた「ご請求額」を0円でも優先する。
          o.billed = firstReceiptCharge(box.innerText) ?? r.orderTotal;
          box.firstChild.textContent = `${o.date}　${o.id}　${r.kind}${r.kind === '領収書' ? '' : '（領収書ページが見つからず）'}`;
        } catch (e) {
          box.firstChild.textContent = `${o.id}　${e.message}`;
          if (/サインイン/.test(e.message)) state.cancel = true;
        }
        status.textContent = `領収書を読み込み中… ${++done} / ${targets.length}`;
        progress(done, targets.length);
        await sleep(400);
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    // 画面上の並びを注文日順にそろえる
    targets.forEach(o => { const b = $(`.arx-receipt[data-id="${o.id}"]`, view); if (b) view.append(b); });
    // AmazonのCSSが当たる前に印刷・PDF保存されないよう、読み込みが終わってからボタンを有効にする
    status.textContent = '領収書の見た目を読み込み中…';
    const cssNg = (await Promise.all(cssLoads)).filter(ok => !ok).length;
    const ng = targets.filter(o => o.kind !== '領収書').length;
    status.textContent = `${done}件を表示しました${ng ? `（うち${ng}件は領収書ページが取れず注文詳細か失敗）` : ''}`
      + (cssNg ? `\nAmazonのCSSが${cssNg}件読み込めませんでした。見た目が崩れていないか確かめてから保存してください` : '');
    btnPrint.disabled = btnPdf.disabled = false;
    setBusy(false);
  }

  function chargeAfterLabel(value) {
    // 金額に括弧が直結する場合は、税込の注記だけを認める。
    const price = value.match(/^\s*[:：]?\s*[￥¥]\s*(0|[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d*)(?=\s|円|（税込み?）|\(税込み?\)|$)/);
    return price ? Number(price[1].replace(/,/g, '')) : null;
  }

  function firstReceiptCharge(body) {
    const parts = body.split('ご請求額');
    for (let i = 1; i < parts.length; i++) {
      if (/(?:前回|次回|前月|翌月|来月|毎月)$/.test(parts[i - 1])) continue;
      const amount = chargeAfterLabel(parts[i]);
      if (amount !== null) return amount;
    }
    return null;
  }

  // freeeへの入力は、独立した「ご請求額」が一つだけある場合に限る。
  function freeeReceiptCharge(body) {
    const parts = body.split('ご請求額');
    if (parts.length !== 2 || !/\s$/.test(parts[0])) return null;
    return chargeAfterLabel(parts[1]);
  }

  // 印刷対象の見出しと本文を確認する。注文詳細のリンクやファイル名は根拠にしない。
  function receiptMetadata(box, orderId) {
    const headings = $$('h1, [role="heading"][aria-level="1"]', box);
    if (headings.length !== 1 || headings[0].innerText?.trim() !== '領収書') return;
    const body = box.innerText.replace(box.firstChild.innerText, ''); // パネルが付けた注文番号を除く
    const ids = new Set(body.match(ORDER_ID));
    if (ids.size !== 1 || !ids.has(orderId)) return;

    return { documentType: 'receipt', amount: freeeReceiptCharge(body) };
  }

  async function savePdfs(view, targets, btn) {
    btn.disabled = true;
    const boxes = $$('.arx-receipt', view);
    document.body.classList.add('arx-printing');
    let ok = 0;
    const failed = [], warns = [], dest = new Set();
    for (const [i, box] of boxes.entries()) {
      const o = targets.find(t => t.id === box.dataset.id);
      if (!o || o.kind === '失敗') { failed.push(box.dataset.id); continue; }
      boxes.forEach(b => b.classList.toggle('arx-skip', b !== box));
      const amount = o.billed ?? o.total ?? 0;
      const filename = `amazon_receipts_${o.date.slice(0, 4)}/${o.date}_Amazon_${o.id}_${amount}${o.kind === '領収書' ? '' : '_注文詳細'}.pdf`;
      status.textContent = `PDF保存中… ${i + 1} / ${boxes.length}`;
      const metadata = o.kind === '領収書' ? receiptMetadata(box, o.id) : undefined;
      const res = await chrome.runtime.sendMessage({ cmd: 'pdf', filename, metadata });
      if (res?.ok) { ok++; res.saved?.forEach(d => dest.add(d)); } else failed.push(`${o.id}（${res?.error || '不明'}）`);
      if (res?.warns?.length) warns.push(`${o.id}（${res.warns.join(' / ')}）`);
      await sleep(300);
    }
    boxes.forEach(b => b.classList.remove('arx-skip'));
    document.body.classList.remove('arx-printing');
    status.textContent = `PDFを${ok}件保存しました${where(dest)}${failed.length ? `\n保存できなかったもの：${failed.join(', ')}` : ''}${warns.length ? `\n一部の保存先で失敗：${warns.join(', ')}` : ''}`;
    btn.disabled = false;
  }

  // ---------- CSV ----------
  function csv() {
    const rows = [['注文日', '注文番号', '種別', '合計', 'ご請求額', 'お届け先', '商品名', '領収書']];
    visible().forEach(o => rows.push([o.date, o.id, o.digital ? 'デジタル' : 'デジタル以外', o.total ?? '', o.billed ?? '', o.dest, o.items.join(' / '), o.kind || '']));
    const body = rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const a = h('a', { href: URL.createObjectURL(new Blob(['﻿' + body], { type: 'text/csv' })), download: `amazon_orders_${periodSel.value}.csv` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
})();
