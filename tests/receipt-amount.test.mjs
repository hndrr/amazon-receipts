import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { loadCloud, pdf } from './load-cloud.mjs';

const content = readFileSync(new URL('../content.js', import.meta.url), 'utf8');
const id = '000-0000000-0000001';

// 注文一覧と領収書を1件ずつ用意し、パネルの操作から実際の送信フォームまで通す。
async function saveReceipt(summary) {
  const { cloud, calls } = loadCloud({
    settings: { freeeEnabled: true, freeeCompanyId: '123' },
    store: { freeeToken: { accessToken: 'token', expiresAt: Date.now() + 3600000 } },
    routes: [{ match: 'https://api.freee.co.jp/api/1/receipts', method: 'POST', body: { receipt: { id: 1 } } }],
  });
  const buttons = new Map();
  const boxes = [];
  const element = tag => ({
    value: '', checked: false, style: {}, dataset: {}, firstChild: {},
    classList: { add() {}, remove() {}, toggle() {} },
    setAttribute(key, value) {
      if (key === 'checked') this.checked = true;
      if (key === 'data-id') { this.dataset.id = value; boxes.push(this); }
    },
    addEventListener(name, listener) { if (name === 'click') this.click = listener; },
    append(...args) { if (tag === 'button') buttons.set(args[0], this); },
    prepend() {}, replaceChildren() {}, querySelector() { return null; },
    querySelectorAll(selector) { return selector === '.arx-receipt' ? boxes : []; },
  });
  const window = {};
  window.top = window;
  const history = { ...element(), textContent: `1件の注文 2025年3月14日 合計 ￥9,999 ${id}` };
  const receipt = { ...element(), textContent: `領収書 ${id} ${summary}` };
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
    window, URL, DOMParser, NodeFilter: { SHOW_TEXT: 4 }, location: { origin: 'https://www.amazon.co.jp' },
    document: { getElementById: () => null, createElement: element, body: element() },
    fetch: async url => ({ url, text: async () => url.includes('/your-orders/orders?') ? 'history' : 'receipt' }),
    setTimeout: fn => fn(),
    chrome: { runtime: { sendMessage: async message => {
      messages.push(message);
      return { ok: true, ...await cloud.sendToCloud(pdf(), message.filename) };
    } } },
  });
  for (const name of ['読み込み', '領収書を表示', '1件ずつPDF保存']) await buttons.get(name).click();
  assert.equal(messages.length, 1);
  assert.equal(calls.length, 1);
  return { filename: messages[0].filename, amount: calls[0].init.body.get('receipt_metadatum_amount') };
}

for (const [label, summary, amount] of [
  ['ポイント利用', '注文合計： ￥1,000 ポイント利用： -￥300 ご請求額： ￥700', 700],
  ['全額ギフト券', 'この注文の合計 ¥2,500 ギフト券 -¥2,500 ご請求額: ¥0', 0],
  ['ご請求額が先', 'ご請求額 ¥1,234 注文合計 ￥1,500', 1234],
  ['注文合計だけ', '注文合計：￥1,500', 1500],
  ['この注文の合計だけ', 'この注文の合計 ¥2,500', 2500],
  ['領収書に金額がなければ注文一覧の合計', '商品名', 9999],
]) {
  test(`領収書のファイル名とfreeeの送信金額：${label}`, async () => {
    assert.deepEqual(await saveReceipt(summary), {
      filename: `amazon_receipts_2025/20250314_Amazon_${id}_${amount}.pdf`,
      amount: String(amount),
    });
  });
}
