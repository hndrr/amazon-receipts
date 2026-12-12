import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCloud, pdf, REDIRECT } from './load-cloud.mjs';

const plain = x => JSON.parse(JSON.stringify(x));
const RECEIPT = 'amazon_receipts_2026/20261203_Amazon_250-1234567-1234567_3980.pdf';
const INVOICE = 'amazon_receipts_2026/20261203_Amazon_250-1234567-1234567_3980_適格請求書.pdf';
const later = () => Date.now() + 3600_000;

test('ファイル名から日付・金額・種類を読む', () => {
  const { cloud } = loadCloud();
  assert.deepEqual(plain(cloud.parseName(RECEIPT)), {
    name: '20261203_Amazon_250-1234567-1234567_3980.pdf',
    year: '2026', month: '12', date: '2026-12-03', amount: 3980, isInvoice: false,
  });
  assert.equal(cloud.parseName(INVOICE).isInvoice, true);
  const other = plain(cloud.parseName('folder/memo.pdf'));
  assert.equal(other.date, '');
  assert.equal(other.amount, null);
});

test('base64 を PDF の Blob に戻す', async () => {
  const { cloud } = loadCloud();
  const blob = cloud.b64ToBlob(Buffer.from('%PDF-1.7').toString('base64'));
  assert.equal(blob.type, 'application/pdf');
  assert.equal(await blob.text(), '%PDF-1.7');
});

test('送り先がどちらも無効なら何も送らない', async () => {
  const { cloud, calls } = loadCloud();
  assert.deepEqual(plain(await cloud.sendToCloud(pdf(), RECEIPT)), { saved: [], errors: [] });
  assert.equal(calls.length, 0);
});

test('保存先の結果：ダウンロードしない設定でどこにも入らなければ失敗', () => {
  const { cloud } = loadCloud();
  assert.deepEqual(plain(cloud.cloudResult(true, { saved: [], errors: ['Drive: x'] })), { ok: true, saved: ['ダウンロード'], warns: ['Drive: x'] });
  assert.deepEqual(plain(cloud.cloudResult(false, { saved: ['freee'], errors: ['Drive: x'] })), { ok: true, saved: ['freee'], warns: ['Drive: x'] });
  assert.deepEqual(plain(cloud.cloudResult(false, { saved: [], errors: ['Drive: x', 'freee: y'] })), { ok: false, error: 'Drive: x / freee: y' });
  assert.equal(cloud.cloudResult(false, { saved: [], errors: [] }).ok, false);
});

// ---------- Google Drive ----------

function driveRoutes(existing = {}) {
  let n = 0;
  return [
    {
      match: 'https://www.googleapis.com/drive/v3/files?', method: 'GET',
      body: u => {
        const q = new URL(u).searchParams.get('q');
        const exact = q.match(/^name = '((?:[^'\\]|\\.)*)'/);
        if (!exact) {
          assert.doesNotMatch(q, /\bname\b/);
          assert.match(q, /mimeType != 'application\/vnd\.google-apps\.folder'/);
        }
        const files = Object.keys(existing)
          .filter(name => exact ? name === exact[1] : name.endsWith('.pdf'))
          .map(name => ({ id: existing[name], name }));
        return { files };
      },
    },
    { match: 'https://www.googleapis.com/drive/v3/files?fields=id', method: 'POST', body: () => ({ id: `folder${++n}` }) },
    { match: 'https://www.googleapis.com/upload/drive/v3/files', method: 'POST', body: { id: 'file1' } },
  ];
}

test('Drive：年・月のフォルダを作ってアップロードする', async () => {
  const { cloud, calls } = loadCloud({
    settings: { driveEnabled: true, googleClientId: 'cid' },
    store: { googleToken: { accessToken: 'g-token', expiresAt: later() } },
    routes: driveRoutes(),
  });
  assert.deepEqual(plain(await cloud.sendToCloud(pdf(), RECEIPT)), { saved: ['Google Drive'], errors: [] });
  const made = calls.filter(c => c.url.startsWith('https://www.googleapis.com/drive/v3/files?fields=id')).map(c => JSON.parse(c.init.body));
  assert.deepEqual(made.map(m => [m.name, m.parents[0]]), [['Amazon領収書', 'root'], ['2026', 'folder1'], ['12', 'folder2']]);
  const upload = calls.find(c => c.url.includes('/upload/'));
  assert.equal(upload.init.headers.Authorization, 'Bearer g-token');
  const meta = JSON.parse(await upload.init.body.get('metadata').text());
  assert.deepEqual(meta, { name: '20261203_Amazon_250-1234567-1234567_3980.pdf', parents: ['folder3'] });
  assert.equal(await upload.init.body.get('file').text(), '%PDF-1.7');
});

test('Drive：同じ名前のファイルがあれば送らない', async () => {
  const { cloud, calls } = loadCloud({
    settings: { driveEnabled: true, googleClientId: 'cid', driveRoot: '経費' },
    store: { googleToken: { accessToken: 'g-token', expiresAt: later() } },
    routes: driveRoutes({ 経費: 'r', 2026: 'y', 12: 'm', '20261203_Amazon_250-1234567-1234567_3980.pdf': 'f' }),
  });
  assert.equal(await cloud.uploadToDrive(pdf(), RECEIPT), 'skip');
  assert.equal(calls.filter(c => c.init.method === 'POST').length, 0);
});

function loadDrivePages(pages) {
  const routes = driveRoutes({ Amazon領収書: 'r', 2026: 'y', 12: 'm' });
  const folders = routes[0].body;
  const requested = [];
  routes[0].body = u => {
    const params = new URL(u).searchParams;
    const query = params.get('q');
    if (!query.includes('mimeType !=')) return folders(u);
    assert.doesNotMatch(query, /\bname\b/);
    assert.match(query, /'m' in parents and trashed = false/);
    assert.match(query, /mimeType != 'application\/vnd\.google-apps\.folder'/);
    assert.match(params.get('fields'), /nextPageToken/);
    assert.match(params.get('fields'), /incompleteSearch/);
    assert.match(params.get('fields'), /files\(id,name\)/);
    const token = params.get('pageToken') ?? 'first';
    assert.ok(pages[token] && !requested.includes(token), token);
    requested.push(token);
    return pages[token];
  };
  const { cloud, calls } = loadCloud({
    store: { googleToken: { accessToken: 'g', expiresAt: later() } }, routes,
  });
  return { cloud, calls, requested };
}

test('Drive：ファイル名で検索せずに月フォルダをたどり、空ページの先にある領収書も再送しない', async () => {
  const { cloud, calls, requested } = loadDrivePages({
    first: { files: [{ id: 'i', name: INVOICE.split('/').pop() }], nextPageToken: 'empty' },
    empty: { files: [], nextPageToken: 'next' },
    next: { files: [{ id: 'r1', name: RECEIPT.split('/').pop() }], nextPageToken: 'unused' },
  });
  assert.equal(await cloud.uploadToDrive(pdf(), RECEIPT.replace('3980', '0')), 'skip');
  assert.deepEqual(requested, ['first', 'empty', 'next']);
  assert.equal(calls.filter(c => c.init.method === 'POST').length, 0);
});

test('Drive：別の注文や独自のファイル名だけがある場合は最後のページまで確認して送る', async () => {
  const { cloud, calls, requested } = loadDrivePages({
    first: { files: [{ id: 'a', name: '20261203_Amazon_250-1234567-1234568_3980.pdf' }], nextPageToken: 'last' },
    last: { files: [{ id: 'b', name: '20261203_Amazon_250-1234567-1234567_3980_控え.pdf' }] },
  });
  assert.equal(await cloud.uploadToDrive(pdf(), RECEIPT), 'ok');
  assert.deepEqual(requested, ['first', 'last']);
  assert.equal(calls.filter(c => c.url.includes('/upload/')).length, 1);
});

test('Drive：一覧が不完全な場合は未保存と判断せず、送信を止める', async () => {
  const { cloud, calls } = loadDrivePages({
    first: { files: [], nextPageToken: 'last' },
    last: { files: [], incompleteSearch: true },
  });
  await assert.rejects(cloud.uploadToDrive(pdf(), RECEIPT), /一覧を取得できませんでした/);
  assert.equal(calls.filter(c => c.init.method === 'POST').length, 0);
});

test('Drive：書類の種類や請求書の連番が違えば送り、金額だけが違えば再送しない', async () => {
  const { cloud, calls } = loadCloud({
    store: { googleToken: { accessToken: 'g', expiresAt: later() } },
    routes: driveRoutes({
      Amazon領収書: 'r', 2026: 'y', 12: 'm',
      [RECEIPT.split('/').pop()]: 'receipt',
      [INVOICE.split('/').pop().replace('.pdf', '_1.pdf')]: 'invoice1',
    }),
  });
  const invoice = INVOICE.replace('3980', '3500');
  assert.equal(await cloud.uploadToDrive(pdf(), invoice.replace('.pdf', '_1.pdf')), 'skip');
  assert.equal(await cloud.uploadToDrive(pdf(), invoice.replace('.pdf', '_2.pdf')), 'ok');
  assert.equal(await cloud.uploadToDrive(pdf(), invoice), 'ok');
  assert.equal(await cloud.uploadToDrive(pdf(), RECEIPT.replace('.pdf', '_注文詳細.pdf')), 'ok');
  assert.equal(calls.filter(c => c.url.includes('/upload/')).length, 3);
});

test('Drive：同時に送ってもフォルダとファイルを重ねて作らない', async () => {
  const existing = {};
  let n = 0;
  const routes = driveRoutes(existing);
  routes[1].body = (u, init) => { const id = `folder${++n}`; existing[JSON.parse(init.body).name] = id; return { id }; };
  routes[2].body = async (u, init) => { existing[JSON.parse(await init.body.get('metadata').text()).name] = 'file'; return { id: 'file' }; };
  const { cloud, calls } = loadCloud({
    settings: { driveEnabled: true, googleClientId: 'cid' },
    store: { googleToken: { accessToken: 'g', expiresAt: later() } },
    routes,
  });
  const results = await Promise.all([cloud.uploadToDrive(pdf(), RECEIPT), cloud.uploadToDrive(pdf(), RECEIPT)]);
  assert.deepEqual(results.sort(), ['ok', 'skip']);
  assert.equal(calls.filter(c => c.url.startsWith('https://www.googleapis.com/drive/v3/files?fields=id')).length, 3);
  assert.equal(calls.filter(c => c.url.includes('/upload/')).length, 1);
});

test('Drive：検索の名前に入った引用符を逃がす', async () => {
  const { cloud, calls } = loadCloud({ routes: driveRoutes() });
  await cloud.driveFind('t', "it's", 'root', false);
  assert.match(new URL(calls[0].url).searchParams.get('q'), /^name = 'it\\'s'/);
});

test('Google：画面を出さない接続に失敗したら、画面を出して接続し直す', async () => {
  const { cloud, data, flows } = loadCloud({
    settings: { googleClientId: 'cid' },
    authFlow: (url, opts) => {
      if (!opts.interactive) throw new Error('interaction_required');
      assert.equal(url.searchParams.get('redirect_uri'), REDIRECT);
      assert.equal(url.searchParams.get('scope'), 'https://www.googleapis.com/auth/drive.file');
      return `${REDIRECT}#access_token=new-token&expires_in=3600`;
    },
  });
  assert.equal(await cloud.googleToken(false), 'new-token');
  assert.deepEqual(flows.map(f => f.interactive), [false, true]);
  assert.equal(new URL(flows[0].url).searchParams.get('prompt'), 'none');
  assert.equal(data.googleToken.accessToken, 'new-token');
});

test('Google：クライアントIDがなければ失敗として返す', async () => {
  const { cloud } = loadCloud({ settings: { driveEnabled: true } });
  const { errors } = plain(await cloud.sendToCloud(pdf(), RECEIPT));
  assert.equal(errors.length, 1);
  assert.match(errors[0], /^Drive: Google のクライアントIDが設定されていません/);
});

// ---------- freee ----------

const freeeSettings = { freeeEnabled: true, freeeClientId: 'fid', freeeClientSecret: 'fsecret', freeeCompanyId: '123' };

test('freee：ファイルボックスに金額・種類を付けて送る（請求書は発行日を送らない）', async () => {
  const { cloud, calls, data } = loadCloud({
    settings: freeeSettings,
    store: { freeeToken: { accessToken: 'f-token', refreshToken: 'r', expiresAt: later() } },
    routes: [{ match: 'https://api.freee.co.jp/api/1/receipts', method: 'POST', body: { receipt: { id: 9 } } }],
  });
  assert.deepEqual(plain(await cloud.sendToCloud(pdf(), INVOICE)), { saved: ['freee'], errors: [] });
  const [call] = calls;
  assert.equal(call.init.headers.Authorization, 'Bearer f-token');
  const f = call.init.body;
  assert.equal(f.get('company_id'), '123');
  assert.equal(f.get('receipt_metadatum_partner_name'), 'Amazon');
  assert.equal(f.get('receipt_metadatum_issue_date'), null);
  assert.equal(f.get('receipt_metadatum_amount'), '3980');
  assert.equal(f.get('document_type'), 'invoice');
  assert.equal(f.get('receipt').name, '20261203_Amazon_250-1234567-1234567_3980_適格請求書.pdf');
  assert.equal(data.freeeSent['123/20261203_Amazon_250-1234567-1234567_3980_適格請求書.pdf'], 9);
});

test('freee：1注文に請求書が複数あるときは金額を送らない', async () => {
  const { cloud, calls } = loadCloud({
    settings: freeeSettings,
    store: { freeeToken: { accessToken: 'f', refreshToken: 'r', expiresAt: later() } },
    routes: [{ match: 'https://api.freee.co.jp/api/1/receipts', method: 'POST', body: { receipt: { id: 2 } } }],
  });
  await cloud.sendToCloud(pdf(), INVOICE.replace('.pdf', '_1.pdf'), { noAmount: true });
  const f = calls[0].init.body;
  assert.equal(f.get('receipt_metadatum_amount'), null);
});

test('freee：領収書には注文日を日付として付ける', async () => {
  const { cloud, calls } = loadCloud({
    settings: freeeSettings,
    store: { freeeToken: { accessToken: 'f', refreshToken: 'r', expiresAt: later() } },
    routes: [{ match: 'https://api.freee.co.jp/api/1/receipts', method: 'POST', body: { receipt: { id: 3 } } }],
  });
  await cloud.sendToCloud(pdf(), RECEIPT);
  const f = calls[0].init.body;
  assert.equal(f.get('receipt_metadatum_issue_date'), '2026-12-03');
  assert.equal(f.get('document_type'), 'receipt');
});

test('freee：同時に送っても送信済みの記録が消えない', async () => {
  let id = 0;
  const { cloud, data } = loadCloud({
    settings: freeeSettings,
    store: { freeeToken: { accessToken: 'f', refreshToken: 'r', expiresAt: later() } },
    routes: [{ match: 'https://api.freee.co.jp/api/1/receipts', method: 'POST', body: () => ({ receipt: { id: ++id } }) }],
  });
  await Promise.all([cloud.uploadToFreee(pdf(), RECEIPT), cloud.uploadToFreee(pdf(), INVOICE)]);
  assert.deepEqual(Object.keys(data.freeeSent).sort(), [RECEIPT, INVOICE].map(n => `123/${n.split('/').pop()}`).sort());
});

test('freee：一度送ったものは送らない', async () => {
  const { cloud, calls } = loadCloud({
    settings: freeeSettings,
    store: {
      freeeToken: { accessToken: 'f-token', refreshToken: 'r', expiresAt: later() },
      freeeSent: { '123/20261203_Amazon_250-1234567-1234567_3980.pdf': 1 },
    },
  });
  assert.equal(await cloud.uploadToFreee(pdf(), RECEIPT), 'skip');
  assert.equal(calls.length, 0);
});

test('freee：旧ファイル名の送信履歴をそのまま使い、金額だけが変わっても再送しない', async () => {
  const freeeSent = {
    '123/20261203_Amazon_250-1234567-1234567_3980.pdf': 1,
    '123/20261203_Amazon_D01-1234567-1234567_3980_適格請求書_1.pdf': true,
  };
  const { cloud, calls, data } = loadCloud({ settings: freeeSettings, store: { freeeSent: { ...freeeSent } } });
  const invoice = 'amazon_receipts_2026/20261203_Amazon_D01-1234567-1234567_3500_適格請求書_1.pdf';
  assert.equal(await cloud.uploadToFreee(pdf(), RECEIPT.replace('3980', '0')), 'skip');
  assert.equal(await cloud.uploadToFreee(pdf(), invoice), 'skip');
  assert.equal(calls.length, 0);
  assert.deepEqual(data.freeeSent, freeeSent);
});

test('freee：別の事業所・注文・書類・連番の履歴や独自のファイル名で送信を止めない', async () => {
  const { cloud, calls } = loadCloud({
    settings: freeeSettings,
    store: {
      freeeToken: { accessToken: 'f', expiresAt: later() },
      freeeSent: {
        '1234/20261203_Amazon_250-1234567-1234567_4200.pdf': 1,
        '123/20261203_Amazon_250-1234567-1234568_4200.pdf': 2,
        '123/20261203_Amazon_250-1234567-1234567_4200_適格請求書_1.pdf': 3,
        '123/20261203_Amazon_250-1234567-1234567_4200_控え.pdf': 4,
        '123/20261204_Amazon_250-1234567-1234567_4200.pdf': 5,
      },
    },
    routes: [{ match: 'https://api.freee.co.jp/api/1/receipts', method: 'POST', body: { receipt: { id: 6 } } }],
  });
  const copy = RECEIPT.replace('.pdf', '_控え.pdf');
  for (const name of [RECEIPT, INVOICE, INVOICE.replace('.pdf', '_2.pdf'), RECEIPT.replace('.pdf', '_注文詳細.pdf'), copy]) {
    assert.equal(await cloud.uploadToFreee(pdf(), name), 'ok', name);
  }
  assert.equal(await cloud.uploadToFreee(pdf(), copy), 'skip');
  assert.equal(await cloud.uploadToFreee(pdf(), RECEIPT.replace('3980', '3500')), 'skip');
  assert.equal(calls.length, 5);
});

test('freee：事業所が選ばれていなければ失敗として返す', async () => {
  const { cloud } = loadCloud({ settings: { ...freeeSettings, freeeCompanyId: '' } });
  assert.match(plain(await cloud.sendToCloud(pdf(), RECEIPT)).errors[0], /^freee: freee の事業所が選ばれていません/);
});

test('freee：期限切れのトークンは更新してから送る', async () => {
  const { cloud, calls, data } = loadCloud({
    settings: freeeSettings,
    store: { freeeToken: { accessToken: 'old', refreshToken: 'refresh-1', expiresAt: Date.now() - 1000 } },
    routes: [
      { match: 'https://accounts.secure.freee.co.jp/public_api/token', method: 'POST', body: { access_token: 'fresh', refresh_token: 'refresh-2', expires_in: 21600 } },
      { match: 'https://api.freee.co.jp/api/1/receipts', method: 'POST', body: { receipt: { id: 1 } } },
    ],
  });
  assert.equal(await cloud.uploadToFreee(pdf(), RECEIPT), 'ok');
  const body = new URLSearchParams(calls[0].init.body);
  assert.equal(body.get('grant_type'), 'refresh_token');
  assert.equal(body.get('refresh_token'), 'refresh-1');
  assert.equal(calls[1].init.headers.Authorization, 'Bearer fresh');
  assert.equal(data.freeeToken.refreshToken, 'refresh-2');
});

test('freee：エラーの中身を警告に載せる', async () => {
  const { cloud } = loadCloud({
    settings: freeeSettings,
    store: { freeeToken: { accessToken: 'f', refreshToken: 'r', expiresAt: later() } },
    routes: [{ match: 'https://api.freee.co.jp/api/1/receipts', method: 'POST', status: 403, body: { errors: [{ messages: ['権限がありません'] }] } }],
  });
  assert.deepEqual(plain(await cloud.sendToCloud(pdf(), RECEIPT)).errors, ['freee: freee 403: 権限がありません']);
});

test('freee：PKCE で接続し、コードをトークンに替える', async () => {
  let challenge;
  const { cloud, calls, data } = loadCloud({
    settings: freeeSettings,
    authFlow: url => {
      assert.equal(url.origin + url.pathname, 'https://accounts.secure.freee.co.jp/public_api/authorize');
      assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
      challenge = url.searchParams.get('code_challenge');
      return `${REDIRECT}?code=abc&state=${url.searchParams.get('state')}`;
    },
    routes: [{ match: 'https://accounts.secure.freee.co.jp/public_api/token', method: 'POST', body: { access_token: 'a', refresh_token: 'r', expires_in: 21600 } }],
  });
  await cloud.connectFreee();
  const body = new URLSearchParams(calls[0].init.body);
  assert.equal(body.get('grant_type'), 'authorization_code');
  assert.equal(body.get('code'), 'abc');
  assert.equal(body.get('redirect_uri'), REDIRECT);
  assert.equal(await cloud.sha256b64url(body.get('code_verifier')), challenge);
  assert.equal(data.freeeToken.accessToken, 'a');
});

test('freee：state が違う応答は受け付けない', async () => {
  const { cloud, calls } = loadCloud({
    settings: freeeSettings,
    authFlow: () => `${REDIRECT}?code=abc&state=other`,
  });
  await assert.rejects(cloud.connectFreee(), /応答が正しくありません/);
  assert.equal(calls.length, 0);
});

// ---------- Amazon から取り直した中身 ----------

test('取り直した中身：PDF ならそのまま使う', async () => {
  const { cloud } = loadCloud();
  const blob = await cloud.pdfFrom(new Response(pdf(), { status: 200 }));
  assert.equal(blob.type, 'application/pdf');
  assert.equal(blob.size, pdf().size);
});

test('取り直した中身：HTML が返ったら送らない', async () => {
  const { cloud } = loadCloud();
  await assert.rejects(cloud.pdfFrom(new Response('<html>サインイン</html>', { status: 200 })), /PDF ではない/);
});

test('取り直した中身：取得に失敗したら送らない', async () => {
  const { cloud } = loadCloud();
  await assert.rejects(cloud.pdfFrom(new Response('', { status: 500 })), /取得 500/);
});
