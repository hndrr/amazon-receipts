import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { loadConnected, pdf } from './load-cloud.mjs';

const content = readFileSync(new URL('../content.js', import.meta.url), 'utf8');
const id = '000-0000000-0000001';

// 注文1件を用意し、パネルの操作から実際の送信フォームまで通す。
async function saveOrder(summary, { exportCsv, invoiceCount = 0, heading = '領収書', h1Count = 1 } = {}) {
  const { cloud, calls } = await loadConnected({
    settings: { freeeEnabled: true, freeeCompanyId: '123' },
    store: { freeeToken: { accessToken: 'token', expiresAt: Date.now() + 3600000 } },
    routes: [{ match: 'https://api.freee.co.jp/api/1/receipts', method: 'POST', body: { receipt: { id: 1 } } }],
  });
  const pageText = `${heading}\n注文日 2025年3月14日\n${id}\n${summary}`;
  const buttons = new Map();
  const boxes = [];
  let csv, downloaded;
  class TestURL extends URL {
    static createObjectURL(blob) { csv = blob; return 'blob:csv'; }
    static revokeObjectURL() {}
  }
  const element = tag => ({
    value: '', checked: false, style: {}, dataset: {}, firstChild: { get innerText() { return this.textContent; } },
    classList: { add() {}, remove() {}, toggle() {} },
    setAttribute(key, value) {
      if (key === 'checked') this.checked = true;
      if (key === 'data-id') { this.dataset.id = value; boxes.push(this); }
      if (key === 'download') this.download = value;
    },
    addEventListener(name, listener) { if (name === 'click') this.click = listener; },
    click() { if (tag === 'a') downloaded = this.download; },
    append(...args) { if (tag === 'button') buttons.set(args[0], this); },
    prepend() {}, replaceChildren() {}, querySelector() { return null; },
    get innerText() { return this.dataset.id ? this.firstChild.innerText + '\n' + pageText : undefined; },
    querySelectorAll(selector) {
      if (selector === '.arx-receipt') return boxes;
      if (this.dataset.id && selector.split(/,\s*/).includes('h1')) {
        return Array.from({ length: h1Count }, () => ({ innerText: heading }));
      }
      return [];
    },
  });
  const window = {};
  window.top = window;
  const history = { ...element(), textContent: `1件の注文 2025年3月14日 合計 ￥9,999 ${id}` };
  const links = Array.from({ length: invoiceCount }, (_, i) => ({ getAttribute: () => `/documents/download/${i}.pdf` }));
  history.querySelectorAll = selector => selector === 'a[href]' ? links : [];
  const receipt = { ...element(), textContent: pageText };
  class DOMParser {
    parseFromString(text) {
      const body = text === 'history' ? history : receipt;
      const doc = { ...element(), body };
      body.ownerDocument = doc;
      const nodes = [{ nodeValue: body.textContent, parentElement: body }];
      doc.createTreeWalker = () => ({ nextNode: () => nodes.shift() });
      return doc;
    }
  }
  const messages = [];
  vm.runInNewContext(content, {
    window, URL: TestURL, Blob, DOMParser, NodeFilter: { SHOW_TEXT: 4 }, location: { origin: 'https://www.amazon.co.jp' },
    document: { getElementById: () => null, createElement: element, body: element() },
    fetch: async url => ({ url, text: async () => url.includes('/your-orders/orders?') ? 'history' : 'receipt' }),
    setTimeout: fn => fn(),
    chrome: { runtime: { sendMessage: async message => {
      messages.push(message);
      return { ok: true, ...await cloud.sendToCloud(pdf(), message.filename, undefined, message.metadata) };
    } } },
  });
  await buttons.get('読み込み').click();
  if (exportCsv) {
    if (exportCsv === 'afterPreview') await buttons.get('領収書を表示').click();
    await buttons.get('CSV').click();
    assert.equal(messages.length, 0);
    assert.equal(calls.length, 0);
    assert.match(downloaded, /^amazon_orders_.*\.csv$/);
    assert.equal(csv.type, 'text/csv');
    return csv.text();
  }
  if (invoiceCount) {
    await buttons.get('請求書類PDF').click();
  } else {
    for (const name of ['領収書を表示', '1件ずつPDF保存']) await buttons.get(name).click();
  }
  assert.equal(messages.length, invoiceCount || 1);
  assert.equal(calls.length, messages.length);
  return calls.map(({ init }, i) => {
    const { company_id, description, receipt, ...fields } = Object.fromEntries(init.body);
    return { filename: messages[i].filename, fields };
  });
}

test('請求書類は適格と決めつけず複数のPDFにだけ連番を付ける', async () => {
  const prefix = `amazon_receipts_2025/20250314_Amazon_${id}_9999_請求書類`;
  assert.deepEqual(await saveOrder('', { invoiceCount: 1 }), [{ filename: prefix + '.pdf', fields: {} }]);
  assert.deepEqual(await saveOrder('', { invoiceCount: 2 }), [
    { filename: prefix + '_1.pdf', fields: {} }, { filename: prefix + '_2.pdf', fields: {} },
  ]);
});

test('クラウド保存を有効にしてもCSVは端末にだけ出力する', async () => {
  const csv = await saveOrder('', { exportCsv: 'beforePreview' });
  assert.match(csv, /^"注文日","注文番号","種別","合計"/);
  assert.ok(csv.includes(`"20250314","${id}","デジタル以外","9999"`));
});

test('印刷用の領収書では見出しと注文番号を照合し、「ご請求額」の次行を読む', async () => {
  const summary = '注文概要\n注文合計：\n￥2,000\nご請求額：\n￥1,234\nお届け済み';
  const [saved] = await saveOrder(summary);
  assert.deepEqual(saved.fields, { document_type: 'receipt', receipt_metadatum_amount: '1234' });
  assert.equal(saved.filename, `amazon_receipts_2025/20250314_Amazon_${id}_1234.pdf`);
  for (const h1Count of [0, 2]) {
    const [ambiguous] = await saveOrder(summary, { h1Count });
    assert.deepEqual(ambiguous.fields, {});
  }
});

for (const [display, expected] of [
  ['￥1,234（税込）', 1234],
  ['¥700(税込)', 700],
  ['￥0（税込み）', 0],
]) {
  test(`金額に税込表記が続く場合もファイル名・CSV・freeeに請求額を使う：${display}`, async () => {
    const summary = `注文合計：￥2,000\nご請求額：\n${display}\nお届け済み`;
    const [saved] = await saveOrder(summary);
    assert.equal(saved.filename, `amazon_receipts_2025/20250314_Amazon_${id}_${expected}.pdf`);
    assert.deepEqual(saved.fields, { document_type: 'receipt', receipt_metadatum_amount: String(expected) });
    const csv = await saveOrder(summary, { exportCsv: 'afterPreview' });
    assert.ok(csv.includes(`"デジタル以外","9999","${expected}"`));
  });
}

for (const [label, summary, amount, charge] of [
  ['ポイント利用', '注文合計： ￥1,000 ポイント利用： -￥300 ご請求額： ￥700', 700, 700],
  ['全額ギフト券', 'この注文の合計 ¥2,500 ギフト券 -¥2,500 ご請求額: ¥0', 0, 0],
  ['ご請求額が先', 'ご請求額 ¥1,234 注文合計 ￥1,500', 1234, 1234],
  ['次回の請求', '次回ご請求額 ￥200', 9999],
  ['注文合計だけ', '注文合計：￥1,500', 1500],
  ['この注文の合計だけ', 'この注文の合計 ¥2,500', 2500],
  ['注文一覧の合計だけ', '商品名', 9999],
]) {
  test(`領収書の金額は明記されたご請求額だけをfreeeに送る：${label}`, async () => {
    const fields = { document_type: 'receipt' };
    if (charge !== undefined) fields.receipt_metadatum_amount = String(charge);
    assert.deepEqual(await saveOrder(summary), [{ filename: `amazon_receipts_2025/20250314_Amazon_${id}_${amount}.pdf`, fields }]);
  });
}

for (const [label, summary, expected] of [
  ['同額の繰り返し', 'ご請求額 ￥700 ご請求額 ￥700', 700],
  ['税込表記の繰り返し', 'ご請求額 ￥700（税込） ご請求額 ￥700（税込）', 700],
  ['異なる金額の併記', 'ご請求額 ￥700 ご請求額 ￥300', 700],
  ['直前に空白なし', '注文概要：ご請求額：￥700', 700],
  ['前の金額に連続', 'ポイント利用 -￥300ご請求額 ￥700', 700],
  ['先頭が0円', 'ご請求額 ￥0 ご請求額 ￥300', 0],
  ['次回分の後に今回分', '次回ご請求額 ￥200 ご請求額 ￥700', 700],
]) {
  test(`ファイル名とCSVは最初の請求額を使い、freeeの金額欄は指定しない：${label}`, async () => {
    const body = '注文合計 ￥1,000 ' + summary;
    const [saved] = await saveOrder(body);
    assert.equal(saved.filename, `amazon_receipts_2025/20250314_Amazon_${id}_${expected}.pdf`);
    assert.deepEqual(saved.fields, { document_type: 'receipt' });
    const csv = await saveOrder(body, { exportCsv: 'afterPreview' });
    assert.ok(csv.includes(`"デジタル以外","9999","${expected}"`));
  });
}

test('ご請求額の形式が不明なときは領収書の種類だけを送る', async () => {
  for (const value of ['￥12,34', '¥45.67', '-￥100', '￥1000000000000', 'USD 10',
    '￥12,34（税込）', '¥45.67(税込)', '￥500（税抜）', '￥500（税込', '￥500(参考)']) {
    const [saved] = await saveOrder('ご請求額：' + value);
    assert.deepEqual(saved.fields, { document_type: 'receipt' }, value);
  }
});

test('注文詳細、曖昧な見出し、複数注文のページから種類や金額を転記しない', async () => {
  for (const heading of ['注文の詳細', '領収書等', '請求書', '領収書を印刷']) {
    const [saved] = await saveOrder('ご請求額 ￥500', { heading });
    assert.deepEqual(saved.fields, {}, heading);
  }
  const [saved] = await saveOrder('ご請求額 ￥500 000-0000000-0000002');
  assert.deepEqual(saved.fields, {});
});
