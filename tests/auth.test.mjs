import { test } from 'node:test';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { loadCloud, loadConnected, pdf, REDIRECT } from './load-cloud.mjs';

const google = { clientId: 'client-id', consent: true };
const freee = { ...google, secret: 'client-secret' };
const invoice = 'amazon_receipts_2026/20261203_Amazon_250-1234567-1234567_3980_適格請求書.pdf';
const path = '123/' + invoice.split('/').pop();
const later = () => Date.now() + 3600_000;
const authFlow = url => {
  const state = url.searchParams.get('state');
  assert.equal(url.searchParams.get('redirect_uri'), REDIRECT);
  assert.ok(state);
  if (url.hostname === 'accounts.google.com') {
    assert.equal(url.searchParams.get('scope'), 'https://www.googleapis.com/auth/drive.file');
    return REDIRECT + '#access_token=google-access&expires_in=3600&state=' + state;
  }
  assert.equal(url.searchParams.get('prompt'), 'select_company');
  return REDIRECT + '?code=abc&state=' + state;
};
const about = { match: 'https://www.googleapis.com/drive/v3/about?', body: { user: { permissionId: 'account1', emailAddress: 'test@example.com' } } };
const freeeToken = { match: 'https://accounts.secure.freee.co.jp/public_api/token', method: 'POST',
  body: { access_token: 'freee-access', refresh_token: 'freee-refresh', expires_in: 21600, company_id: '123' } };
const companies = { match: 'https://api.freee.co.jp/api/1/companies', body: { companies: [{ id: 456, name: '別会社' }, { id: 123, name: 'テスト' }] } };

test('Google：再起動後は操作時だけ非対話で同一アカウントを確認する', async () => {
  const env = loadCloud({ authFlow, routes: [about] });
  await env.cloud.connectCloud('google', google);
  assert.equal(env.data.driveEnabled, false);
  assert.equal((await env.cloud.connectionStatus()).google.destination, 'test@example.com');
  assert.equal(env.session.googleToken.accessToken, 'google-access');
  assert.doesNotMatch(JSON.stringify(env.data), /client-id|example.com|google-access/);
  const next = loadCloud({ store: env.data, keys: env.keys, authFlow, routes: [about] });
  assert.equal((await next.cloud.connectionStatus()).google.state, 'silent');
  assert.equal(next.flows.length, 0);
  assert.equal(await next.cloud.googleToken(), 'google-access');
  assert.equal(next.flows[0].interactive, false);
  assert.equal(new URL(next.flows[0].url).searchParams.get('prompt'), 'none');
  assert.equal(new URL(env.flows[0].url).searchParams.has('login_hint'), false);
  assert.equal(new URL(next.flows[0].url).searchParams.get('login_hint'), 'test@example.com');
  assert.notEqual(new URL(next.flows[0].url).searchParams.get('state'), new URL(env.flows[0].url).searchParams.get('state'));
});

test('Google：期限切れ後の再認証でメールの代わりに表示名を送らない', async () => {
  const env = loadCloud({ authFlow, routes: [
    { ...about, body: { user: { permissionId: 'account1', displayName: '表示名' } } },
  ] });
  await env.cloud.connectCloud('google', google);
  env.session.googleToken.expiresAt = Date.now() - 1;
  assert.equal(await env.cloud.googleToken(), 'google-access');
  assert.equal(env.flows.length, 2);
  assert.equal(new URL(env.flows[1].url).searchParams.has('login_hint'), false);
});

test('Google：アカウント変更後は送信せず、明示的な再接続と送信先確認を必要とする', async () => {
  const { cloud, data, calls } = await loadConnected({
    settings: { driveEnabled: true, googleClientId: google.clientId }, authFlow,
    routes: [{ ...about, body: { user: { permissionId: 'changed', emailAddress: 'other@example.com' } } }],
  });
  const sent = await cloud.sendToCloud(pdf(), invoice);
  assert.match(sent.errors[0], /アカウントが変わりました/);
  assert.equal(calls.length, 1);
  assert.equal(data.driveEnabled, false);
  assert.equal((await cloud.connectionStatus()).google.state, 'needs-auth');
  await cloud.connectCloud('google', google);
  const info = (await cloud.connectionStatus()).google;
  assert.equal(info.destination, 'other@example.com');
  assert.equal(data.driveEnabled, false);
  await assert.rejects(cloud.saveSettings({ driveEnabled: true, googleBinding: 'g' }), /接続先/);
  await cloud.saveSettings({ driveEnabled: true, googleBinding: info.binding });
  assert.equal(data.driveEnabled, true);
});

test('Google：認証キャンセル時に対話画面を勝手に開かず、失敗後も接続先を変えない', async () => {
  const { cloud, flows, session } = await loadConnected({ settings: { googleClientId: google.clientId },
    authFlow() { throw new Error('秘密のエラー情報'); } });
  await assert.rejects(cloud.googleToken(), /再接続/);
  await assert.rejects(cloud.connectCloud('google', google), /認証を完了/);
  assert.deepEqual(flows.map(f => f.interactive), [false, true]);
  assert.equal(session.googleToken, undefined);
  assert.equal((await cloud.readPrivate('googleAuth')).accountId, 'account1');
});

test('Google：認証画面の一時的な障害では接続を維持し、次回に再試行', async () => {
  let attempts = 0;
  const { cloud, data, calls } = await loadConnected({
    settings: { driveEnabled: true, googleClientId: 'g' }, routes: [about],
    authFlow(url) {
      if (++attempts === 1) throw new Error('offline');
      return authFlow(url);
    },
  });
  const result = await cloud.sendToCloud(pdf(), invoice);
  assert.equal(result.errors.length, 1);
  assert.equal(calls.length, 0);
  assert.equal(data.driveEnabled, true);
  assert.equal((await cloud.connectionStatus()).google.state, 'silent');
  assert.equal(await cloud.googleToken(), 'google-access');
});

test('Google：stateを検証できた再認証要求では保存をオフにする', async () => {
  const { cloud, data } = await loadConnected({
    settings: { driveEnabled: true, googleClientId: 'g' },
    authFlow: url => REDIRECT + '#error=login_required&state=' + url.searchParams.get('state'),
  });
  await assert.rejects(cloud.googleToken(), /再接続/);
  assert.equal(data.driveEnabled, false);
  assert.equal((await cloud.connectionStatus()).google.state, 'needs-auth');
});

test('Google：偽の再認証要求で保存設定を変更しない', async () => {
  const { cloud, data, calls } = await loadConnected({
    settings: { driveEnabled: true, googleClientId: 'g' },
    authFlow: () => REDIRECT + '#error=login_required&state=wrong',
  });
  await assert.rejects(cloud.googleToken(), /応答が正しくありません/);
  assert.equal(data.driveEnabled, true);
  assert.equal(calls.length, 0);
});

test('freee：事業所照合の応答が壊れているときは接続を切り替えない', async () => {
  const { cloud, data, session } = await loadConnected({
    settings: { freeeEnabled: true }, store: { freeeToken: { accessToken: 'old', expiresAt: later() } },
    authFlow, routes: [freeeToken, { ...companies, body: '{"companies":' }],
  });
  await assert.rejects(cloud.connectCloud('freee', freee), /事業所/);
  assert.equal(session.freeeToken.accessToken, 'old');
  assert.equal(data.freeeEnabled, true);
});

test('Google：再接続の完了後は新しいトークンだけを使い、解除時に削除する', async () => {
  const { cloud, session, data, flows } = await loadConnected({
    settings: { driveEnabled: true }, store: { googleToken: { accessToken: 'old', expiresAt: later() } },
    authFlow, routes: [about, { match: 'https://oauth2.googleapis.com/revoke', method: 'POST' }],
  });
  await cloud.connectCloud('google', google);
  assert.equal(data.driveEnabled, false);
  assert.equal(Object.keys(session).length, 1);
  assert.equal(await cloud.googleToken(), 'google-access');
  assert.equal((await cloud.disconnectCloud('google')).revoked, true);
  assert.equal(flows.length, 1);
  assert.deepEqual(session, {});
});

for (const provider of ['google', 'freee']) {
  for (const area of ['session', 'local']) {
    test(provider + '：再接続で' + area + 'の保存に失敗しても旧接続とトークンは維持', async () => {
      const token = { accessToken: 'old', expiresAt: later() };
      const { cloud, session, data } = await loadConnected({
        settings: { driveEnabled: true, freeeEnabled: true },
        store: { googleToken: token, freeeToken: token }, authFlow, routes: [about, freeeToken, companies],
      });
      const before = structuredClone({ session, data });
      cloud.chrome.storage[area].set = async () => { throw new Error('書き込み失敗'); };
      await assert.rejects(cloud.connectCloud(provider, freee), /書き込み失敗/);
      assert.deepEqual({ session, data }, before);
    });
  }
  test(provider + '：state違い、別のリダイレクト先、未同意、権限なしを拒否', async () => {
    for (const modify of [value => value.replace(/state=.+$/, 'state=wrong'), value => value.replace(REDIRECT, REDIRECT + 'other'),
      value => value.replace(REDIRECT, 'https://example.org/'), value => value + '&state=extra',
      value => value + '&error=access_denied', value => value + '&' + (provider === 'google' ? 'access_token' : 'code') + '=extra']) {
      const { cloud, calls, flows, data } = loadCloud({ authFlow: url => modify(authFlow(url)) });
      await assert.rejects(cloud.connectCloud(provider, freee), /応答が正しくありません/);
      await assert.rejects(cloud.connectCloud(provider, { ...freee, consent: false }), /送信内容/);
      cloud.chrome.permissions.contains = async () => false;
      await assert.rejects(cloud.connectCloud(provider, freee), /許可/);
      assert.equal(flows.length, 1);
      assert.equal(calls.length, 0);
      assert.deepEqual(data, { cloudStorageVersion: 1 });
    }
  });
}

test('ダウンロード中に接続先が変わった場合、新しい送信先には送らない', async () => {
  const { cloud, calls } = await loadConnected({
    settings: { driveEnabled: true, googleClientId: 'google', freeeEnabled: true, freeeCompanyId: '123' },
  });
  const plan = await cloud.cloudPlan(await cloud.getSettings());
  await cloud.writePrivate('googleAuth', { binding: 'changed', clientId: 'other' });
  await cloud.writePrivate('freeeAuth', { binding: 'changed', companyId: '456' });
  const result = await cloud.sendToCloud(pdf(), invoice, {}, plan);
  assert.equal(result.errors.length, 2);
  for (const error of result.errors) assert.match(error, /接続先が変わりました/);
  assert.equal(calls.length, 0);
});

test('freee：PKCE・事業所を検証し送信先をトークンの事業所に固定', async () => {
  let challenge;
  const exchange = { ...freeeToken, body: (_url, init) => {
    const expected = createHash('sha256').update(init.body.get('code_verifier')).digest('base64url');
    assert.equal(challenge, expected);
    return freeeToken.body;
  } };
  const { cloud, data, calls, session, flows } = loadCloud({ authFlow(url) {
    challenge = url.searchParams.get('code_challenge');
    return authFlow(url);
  }, routes: [
    exchange, companies, { match: 'https://api.freee.co.jp/api/1/receipts', body: { receipt: { id: 9 } } },
  ] });
  await cloud.connectCloud('freee', freee);
  const params = new URL(flows[0].url).searchParams;
  assert.equal(params.get('code_challenge_method'), 'S256');
  const body = calls[0].init.body;
  assert.equal(body.get('grant_type'), 'authorization_code');
  assert.equal(body.get('code'), 'abc');
  assert.equal(body.get('redirect_uri'), REDIRECT);
  assert.match(body.get('code_verifier'), /^[\w-]{43,128}$/);
  const status = await cloud.connectionStatus();
  assert.match(status.freee.destination, /テスト.*123/);
  assert.doesNotMatch(JSON.stringify([data, status]), /freee-access|freee-refresh|client-secret|client-id/);
  assert.equal(session.freeeToken.accessToken, 'freee-access');
  assert.equal(session.freeeToken.refreshToken, undefined);
  assert.equal(data.freeeEnabled, false);
  await cloud.saveSettings({ freeeEnabled: true, freeeBinding: status.freee.binding, freeeCompanyId: '456' });
  await cloud.sendToCloud(pdf(), invoice);
  assert.equal(calls[2].init.body.get('company_id'), '123');
  assert.equal(data.freeeCompanyId, undefined);
});

test('freee：認可時に事業所がない場合や更新で事業所が変わる場合は停止', async () => {
  const noCompany = { ...freeeToken, body: { ...freeeToken.body, company_id: undefined } };
  const first = loadCloud({ authFlow, routes: [noCompany] });
  await assert.rejects(first.cloud.connectCloud('freee', freee), /事業所/);
  assert.equal(first.data.freeeAuth, undefined);
  const second = await loadConnected({ settings: { freeeEnabled: true, freeeCompanyId: '456' }, routes: [freeeToken] });
  await assert.rejects(second.cloud.uploadToFreee(pdf(), invoice), /事業所/);
  assert.equal(second.calls.length, 1);
  assert.equal(second.data.freeeEnabled, false);
});

test('freee：再起動後の更新要求を直列化し使い切りのトークンを一度だけ更新', async () => {
  const { cloud, calls, data } = await loadConnected({ settings: { freeeCompanyId: '123' }, routes: [freeeToken] });
  const values = await Promise.all([cloud.freeeToken('123'), cloud.freeeToken('123')]);
  assert.deepEqual(values, ['freee-access', 'freee-access']);
  assert.equal(calls.length, 1);
  assert.equal((await cloud.readPrivate('freeeAuth')).refreshToken, 'freee-refresh');
  assert.doesNotMatch(JSON.stringify(data), /freee-access|freee-refresh/);
});

for (const provider of ['google', 'freee']) {
  for (const ok of [true, false]) {
    test(provider + '：失効' + (ok ? '成功' : '失敗') + '時も対象の端末内接続だけを消し履歴は維持', async () => {
      const url = provider === 'google' ? 'https://oauth2.googleapis.com/revoke' : 'https://accounts.secure.freee.co.jp/public_api/revoke';
      const { cloud, calls, data, session } = await loadConnected({
        settings: { driveEnabled: true, freeeEnabled: true },
        store: { googleToken: { accessToken: 'g-token', expiresAt: later() }, freeeToken: { accessToken: 'f-token', expiresAt: later() }, freeeSent: { [path]: 42 } },
        routes: [{ match: url, method: 'POST', status: ok ? 200 : 503 }],
      });
      const other = provider === 'google' ? 'freee' : 'google';
      assert.equal((await cloud.disconnectCloud(provider)).revoked, ok);
      assert.deepEqual(calls.map(c => c.init.body.get('token')), provider === 'google' ? ['g-token'] : ['refresh', 'f-token']);
      assert.equal(data[provider + 'Auth'], undefined);
      assert.equal(session[provider + 'Token'], undefined);
      assert.ok(session[other + 'Token'] && data[other + 'Auth']);
      assert.equal((await cloud.readPrivate('sentHistory'))[path], 42);
      await assert.rejects(cloud.disconnectCloud('other'), /不明/);
    });
  }
}

test('失効の通信に失敗しても成功扱いにしない', async () => {
  const { cloud, data } = await loadConnected({ settings: { freeeCompanyId: '123' } });
  assert.equal((await cloud.disconnectCloud('freee')).revoked, false);
  assert.equal(data.freeeAuth, undefined);
});

test('認証先の一時障害時はPDFを送らず、不要な再接続を求めない', async () => {
  const { cloud, calls, data } = await loadConnected({
    settings: { driveEnabled: true, freeeEnabled: true, googleClientId: 'g', freeeCompanyId: '123' },
    authFlow, routes: [{ ...about, status: 503 }, { ...freeeToken, status: 429 }],
  });
  const result = await cloud.sendToCloud(pdf(), invoice);
  assert.equal(result.saved.length, 0);
  assert.equal(result.errors.length, 2);
  assert.equal(calls.length, 2);
  for (const error of result.errors) assert.match(error, /一時的/);
  assert.ok(data.driveEnabled && data.freeeEnabled);
  assert.equal((await cloud.connectionStatus()).google.state, 'silent');
  assert.equal((await cloud.connectionStatus()).freee.state, 'connected');
});
