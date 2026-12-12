import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCloud, loadConnected, pdf } from './load-cloud.mjs';

const receipt = '20261203_Amazon_250-1234567-1234567_3980.pdf';
const legacy = {
  localEnabled: false, localDirectory: 'selected', driveRoot: 'Test',
  googleClientId: 'old-google-id', freeeClientId: 'old-freee-id', freeeClientSecret: 'old-secret',
  driveEnabled: true, freeeEnabled: true, freeeCompanyId: '123',
  googleToken: { accessToken: 'old-token' }, freeeToken: { accessToken: 'old-token', refreshToken: 'old-refresh' },
  freeeSent: { ['123/' + receipt]: 100 },
};

test('旧設定がない場合も初回だけ旧版のホスト権限を返し、次の起動では権限を維持', async () => {
  const first = loadCloud();
  const removed = [];
  const remove = async hosts => { removed.push(...hosts.origins); return true; };
  first.cloud.chrome.permissions.remove = remove;
  await first.cloud.vaultReady();
  assert.ok(removed.includes('https://www.googleapis.com/*'));
  assert.ok(removed.includes('https://api.freee.co.jp/*'));
  const count = removed.length;
  const next = loadCloud({ store: first.data });
  next.cloud.chrome.permissions.remove = remove;
  await next.cloud.vaultReady();
  assert.equal(removed.length, count);
});

test('初回の同時接続で同じ鍵を共有し、どちらの設定も復号できる', async () => {
  const { cloud, keys } = loadCloud();
  await Promise.all(['googleAuth', 'freeeAuth'].map(k => cloud.writePrivate(k, { clientId: k })));
  assert.equal(keys.size, 1);
  const vault = await cloud.readVault();
  assert.equal(vault.googleAuth.clientId, 'googleAuth');
  assert.equal(vault.freeeAuth.clientId, 'freeeAuth');
});

test('履歴だけが破損した場合でも両サービスへの送信を停止し、セッションを消す', async () => {
  const token = { accessToken: 'token', expiresAt: Date.now() + 3600000 };
  const { cloud, data, calls, session } = await loadConnected({
    settings: { driveEnabled: true, freeeEnabled: true },
    store: { googleToken: token, freeeToken: token, freeeSent: { ['123/' + receipt]: 100 } },
  });
  data.sentHistory.data = 'corrupt';
  const result = await cloud.sendToCloud(pdf(), receipt);
  assert.match(result.errors[0], /復号/);
  assert.equal(calls.length, 0);
  assert.deepEqual(session, {});
  assert.equal(data.driveEnabled, false);
  assert.equal(data.freeeEnabled, false);
  await assert.rejects(cloud.connectionStatus(), /復号/);
});

test('旧データを検証後に置換し、送信履歴・端末設定を保ったまま一度だけ再認証を要求', async () => {
  const { cloud, keys, session, data, calls } = loadCloud({ store: legacy });
  await Promise.all([cloud.vaultReady(), cloud.vaultReady()]);
  assert.equal(cloud.chrome.storage.local.access, 'TRUSTED_CONTEXTS');
  assert.equal(cloud.chrome.storage.session.access, 'TRUSTED_CONTEXTS');
  assert.equal(keys.get('aes').extractable, false);
  assert.equal(keys.get('aes').algorithm.length, 256);
  assert.equal(keys.get('aes').algorithm.name, 'AES-GCM');
  assert.equal(data.localEnabled, false);
  assert.equal(data.localDirectory, 'selected');
  assert.equal(data.driveRoot, 'Test');
  assert.equal(data.driveEnabled, false);
  assert.equal(data.freeeEnabled, false);
  assert.deepEqual(session, {});
  assert.doesNotMatch(JSON.stringify(data), /old-|250-1234567/);
  assert.equal((await cloud.readPrivate('googleAuth')).clientId, legacy.googleClientId);
  assert.equal((await cloud.readPrivate('freeeAuth')).secret, legacy.freeeClientSecret);
  const status = await cloud.connectionStatus();
  assert.ok(status.google.legacy && status.freee.legacy);
  await cloud.sendToCloud(pdf(), receipt);
  assert.equal(calls.length, 0);
  const next = loadCloud({ store: data, keys });
  await next.cloud.vaultReady();
  assert.deepEqual(next.data, data);
  await next.cloud.writePrivate('freeeAuth', { binding: 'next', companyId: '123' });
  await next.cloud.saveSettings({ freeeEnabled: true, freeeBinding: 'next' });
  assert.equal(await next.cloud.uploadToFreee(pdf(), receipt.replace('3980', '100')), 'skip');
  assert.equal(next.calls.length, 0);
});

test('暗号文は毎回異なるIVを使い、別項目への差し替えも検出する', async () => {
  const { cloud, data } = loadCloud();
  const value = { clientId: 'x'.repeat(120000) };
  await cloud.writePrivate('googleAuth', value);
  const first = data.googleAuth;
  assert.equal(Buffer.from(first.iv, 'base64').length, 12);
  await cloud.writePrivate('googleAuth', value);
  assert.notEqual(first.iv, data.googleAuth.iv);
  assert.equal((await cloud.readPrivate('googleAuth')).clientId, value.clientId);
  data.freeeAuth = first;
  await assert.rejects(cloud.readPrivate('freeeAuth'), /復号/);
});

for (const issue of ['鍵の消失', '暗号文の破損']) {
  test(issue + '時は送信を止め、明示的なリセットまで暗号文を保持する', async () => {
    const { cloud, data, keys, calls } = await loadConnected({ settings: { freeeEnabled: true, freeeCompanyId: '123' } });
    if (issue === '鍵の消失') keys.clear();
    else data.freeeAuth.data = 'corrupt';
    const before = data.freeeAuth.data;
    const result = await cloud.sendToCloud(pdf(), receipt);
    assert.match(result.errors[0], /復号/);
    assert.equal(calls.length, 0);
    assert.equal(data.freeeAuth.data, before);
    await assert.rejects(cloud.connectionStatus(), /復号/);
    await cloud.resetVault();
    assert.equal(data.freeeAuth, undefined);
    assert.equal(data.freeeEnabled, false);
    await cloud.writePrivate('freeeAuth', { clientId: 'recovered' });
    assert.equal((await cloud.readPrivate('freeeAuth')).clientId, 'recovered');
  });
}

test('保存の検証失敗や削除中断時には原本を保持し、次の起動で移行を再開', async () => {
  const { cloud, keys, data } = loadCloud({ store: legacy });
  const storage = cloud.chrome.storage.local;
  const set = storage.set;
  storage.set = async obj => {
    await set(obj);
    if (obj.sentHistory) data.sentHistory.data = 'broken';
  };
  await assert.rejects(cloud.vaultReady(), /復号/);
  assert.deepEqual(data.freeeSent, legacy.freeeSent);
  assert.equal(data.freeeClientSecret, legacy.freeeClientSecret);
  assert.equal(data.freeeEnabled, false);
  storage.set = set;
  storage.remove = async () => { throw new Error('中断'); };
  await assert.rejects(cloud.vaultReady(), /中断/);
  assert.equal(data.googleClientId, legacy.googleClientId);
  const next = loadCloud({ store: data, keys });
  await next.cloud.vaultReady();
  assert.equal(next.data.freeeSent, undefined);
  assert.equal((await next.cloud.readPrivate('sentHistory'))['123/' + receipt], 100);
});
