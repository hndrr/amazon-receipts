// サービスごとに送信・接続変更・解除を直列化する。
function serial() {
  let tail = Promise.resolve();
  return fn => {
    const run = tail.then(fn);
    tail = run.catch(() => {});
    return run;
  };
}
const driveQueue = serial();
const freeeQueue = serial();
const refreshQueue = serial();
const lockBoth = fn => driveQueue(() => freeeQueue(fn));

function randomString(n = 48) {
  return toBase64(crypto.getRandomValues(new Uint8Array(n))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256b64url(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return toBase64(new Uint8Array(d)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const enabledKey = provider => provider === 'google' ? 'driveEnabled' : 'freeeEnabled';
const reauth = '保存先の設定から再接続してください。';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const FREEE_BASE = 'https://accounts.secure.freee.co.jp/public_api/';

// 回線障害やサービス側の一時エラーで、確認済みの接続を失わないようにする。
class CloudUnavailable extends Error {}
class ReauthorizationRequired extends Error {}

async function cloudFetch(url, init) {
  let res;
  try {
    res = await fetch(url, { ...init, redirect: 'error', credentials: 'omit' });
  } catch {
    throw new CloudUnavailable('通信に失敗しました。接続状態と保存先を確認してください。');
  }
  if (res.status === 429 || res.status >= 500) {
    throw new CloudUnavailable('サービスを一時的に利用できません（' + res.status + '）。保存先を確認してください。');
  }
  return res;
}

async function requirePermission(provider) {
  if (!await chrome.permissions.contains(CLOUD_HOSTS[provider])) {
    throw new Error('通信が許可されていません。' + reauth);
  }
}

// 再接続時は未使用のスロットに保存し、暗号化した接続情報と一緒に参照先を切り替える。
const tokenKey = (provider, auth) => provider + (auth?.alternate ? 'TokenAlt' : 'Token');

async function sessionToken(provider, auth) {
  const name = tokenKey(provider, auth);
  const t = (await chrome.storage.session.get(name))[name];
  return auth?.binding && auth.binding === t?.binding ? t : null;
}

async function forgetRejectedToken(provider, token) {
  const auth = await readPrivate(provider + 'Auth');
  if ((await sessionToken(provider, auth))?.accessToken === token) {
    await chrome.storage.session.remove(tokenKey(provider, auth));
  }
}

async function cacheToken(provider, auth, reply) {
  const lifetime = Number(reply.expires_in);
  if (!reply.access_token || !Number.isFinite(lifetime) || lifetime <= 0) throw new Error(reauth);
  await chrome.storage.session.set({ [tokenKey(provider, auth)]: {
    binding: auth.binding, accessToken: reply.access_token, expiresAt: Date.now() + lifetime * 1000,
  } });
  return reply.access_token;
}

function usable(t) {
  return t?.accessToken && t.expiresAt > Date.now() + 60000;
}

// ID・Secret・トークンを設定画面に渡さない。binding は接続ごとに変わる確認用の識別子。
async function connectionStatus() {
  const vault = await readVault();
  const result = {};
  for (const provider of ['google', 'freee']) {
    const auth = vault[provider + 'Auth'];
    const token = await sessionToken(provider, auth);
    const connected = auth?.binding && !auth.needsAuth && await chrome.permissions.contains(CLOUD_HOSTS[provider]);
    result[provider] = {
      state: !auth ? 'disconnected' : !connected ? 'needs-auth'
        : provider === 'google' && !usable(token) ? 'silent' : 'connected',
      binding: auth?.binding || '', legacy: !!auth?.legacy,
      configured: !!auth?.clientId && (provider === 'google' || !!auth.secret),
      destination: provider === 'google' ? auth?.account || ''
        : auth?.companyId ? (auth.companyName || '事業所') + '（ID ' + auth.companyId + '）' : '',
    };
  }
  result.hasHistory = !!vault.sentHistory && Object.keys(vault.sentHistory).length > 0;
  return result;
}

async function oauthResponse(url, interactive, fragment) {
  const state = randomString(24);
  const callback = chrome.identity.getRedirectURL();
  url.searchParams.set('state', state);
  url.searchParams.set('redirect_uri', callback);
  let redirect;
  try {
    redirect = new URL(await chrome.identity.launchWebAuthFlow({ url: url.href, interactive }));
  } catch {
    throw new Error(interactive ? '認証を完了できませんでした。' :
      '自動認証に失敗しました。もう一度保存し、失敗が続く場合は' + reauth);
  }
  const p = fragment ? new URLSearchParams(redirect.hash.slice(1)) : redirect.searchParams;
  const field = fragment ? 'access_token' : 'code';
  if (redirect.origin + redirect.pathname !== callback || redirect.username || redirect.password ||
      (fragment ? redirect.search : redirect.hash) ||
      p.getAll('state').length !== 1 || p.get('state') !== state) {
    throw new Error('認証の応答が正しくありません。' + reauth);
  }
  if (!interactive && !p.has(field) && p.getAll('error').length === 1 &&
      ['login_required', 'consent_required', 'interaction_required', 'account_selection_required',
        'access_denied', 'invalid_grant'].includes(p.get('error'))) {
    throw new ReauthorizationRequired(reauth);
  }
  if (p.has('error') || p.getAll(field).length !== 1) {
    throw new Error('認証の応答が正しくありません。' + reauth);
  }
  return p;
}

async function googleGrant(clientId, interactive, loginHint) {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: clientId, response_type: 'token', scope: DRIVE_SCOPE,
    prompt: interactive ? 'select_account' : 'none',
  });
  // Googleに複数アカウントでログインしている場合も、認可済みのメールだけを候補にする。
  // 表示名は送らず、認証後の送信先は従来どおりDriveのpermissionIdで確認する。
  if (!interactive && /^[^\s@]+@[^\s@]+$/.test(loginHint)) url.searchParams.set('login_hint', loginHint);
  const params = await oauthResponse(url, interactive, true);
  const reply = Object.fromEntries(params);
  if (!reply.access_token || !Number.isFinite(Number(reply.expires_in)) || !(Number(reply.expires_in) > 0) ||
      (reply.scope && !reply.scope.split(' ').includes(DRIVE_SCOPE))) throw new Error(reauth);
  const { user } = await drive('/drive/v3/about?fields=user(permissionId,emailAddress,displayName)', {}, reply.access_token);
  if (!user?.permissionId) throw new Error('Googleアカウントを確認できません。' + reauth);
  const account = user.emailAddress || (user.displayName || 'Google') + '（ID ' + user.permissionId + '）';
  return { reply, account, accountId: user.permissionId };
}

async function googleToken() {
  await requirePermission('google');
  const auth = await readPrivate('googleAuth');
  if (!auth?.binding || auth.needsAuth) throw new Error(reauth);
  const current = await sessionToken('google', auth);
  if (usable(current)) return current.accessToken;
  // 無人で別アカウントに切り替えない。保存操作から対話認証は開かない。
  try {
    const grant = await googleGrant(auth.clientId, false, auth.account);
    if (grant.accountId !== auth.accountId) throw new ReauthorizationRequired('Googleアカウントが変わりました。' + reauth);
    return await cacheToken('google', auth, grant.reply);
  } catch (e) {
    if (e instanceof ReauthorizationRequired) {
      await writePrivate('googleAuth', { ...auth, needsAuth: true }, { driveEnabled: false });
    }
    throw e;
  }
}

async function freeeGrant(auth, params) {
  const res = await cloudFetch(FREEE_BASE + 'token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: auth.clientId, client_secret: auth.secret, redirect_uri: chrome.identity.getRedirectURL(), ...params,
    }),
  });
  const reply = await res.json().catch(() => ({}));
  if (!res.ok || !reply.access_token || !reply.refresh_token ||
      !Number.isFinite(Number(reply.expires_in)) || !(Number(reply.expires_in) > 0)) {
    throw new Error('freeeの認証に失敗しました。' + reauth);
  }
  return reply;
}

async function connectFreee(auth) {
  const verifier = randomString();
  const url = new URL(FREEE_BASE + 'authorize');
  url.search = new URLSearchParams({
    response_type: 'code', client_id: auth.clientId, prompt: 'select_company',
    code_challenge: await sha256b64url(verifier), code_challenge_method: 'S256',
  });
  const p = await oauthResponse(url, true, false);
  if (!p.get('code')) throw new Error(reauth);
  const reply = await freeeGrant(auth, { grant_type: 'authorization_code', code: p.get('code'), code_verifier: verifier });
  const companyId = String(reply.company_id || '');
  if (!/^[1-9]\d*$/.test(companyId)) throw new Error('認可した事業所を確認できません。' + reauth);
  auth.companyId = companyId;
  auth.refreshToken = reply.refresh_token;
  // 事業所名は表示用。送信時に使用するIDは認可応答だけから取得する。
  const response = await freeeApi('/api/1/companies', {}, reply.access_token);
  const info = await response.json().catch(() => null);
  const company = Array.isArray(info?.companies) && info.companies.find(c => String(c.id) === companyId);
  if (!company) throw new Error('認可した事業所を確認できません。' + reauth);
  auth.companyName = company.display_name || company.name || '';
  return reply;
}

async function connectCloud(provider, input) {
  if (input.consent !== true) throw new Error('送信内容をご確認ください。');
  await requirePermission(provider);
  const name = provider + 'Auth';
  const old = (await readVault())[name];
  try {
    await authorizeCloud(provider, input, old);
  } catch (error) {
    if (!old?.binding) await chrome.permissions.remove(CLOUD_HOSTS[provider]).catch(() => {});
    throw error;
  }
}

async function authorizeCloud(provider, input, old) {
  const clientId = input.clientId?.trim() || old?.clientId;
  if (!clientId) throw new Error('クライアントIDを入力してください。');
  const auth = { clientId, binding: randomString(16), alternate: !!old?.binding && !old.alternate };
  let reply;
  if (provider === 'freee') {
    auth.secret = input.secret?.trim() || (clientId === old?.clientId && old.secret);
    if (!auth.secret) throw new Error('Client Secretを入力してください。');
    reply = await connectFreee(auth);
  } else {
    const grant = await googleGrant(clientId, true);
    auth.accountId = grant.accountId;
    auth.account = grant.account;
    reply = grant.reply;
  }
  // 新規接続・再接続とも、送信先を表示し「設定を保存」するまでは送信しない。
  await cacheToken(provider, auth, reply);
  try {
    await writePrivate(provider + 'Auth', auth, { [enabledKey(provider)]: false });
  } catch (error) {
    await chrome.storage.session.remove(tokenKey(provider, auth));
    throw error;
  }
  if (old?.binding) await chrome.storage.session.remove(tokenKey(provider, old)).catch(() => {});
}

function freeeToken(companyId) {
  return refreshQueue(async () => {
    await requirePermission('freee');
    const auth = await readPrivate('freeeAuth');
    if (!auth?.binding || !auth.refreshToken || auth.needsAuth || auth.companyId !== companyId) throw new Error(reauth);
    const current = await sessionToken('freee', auth);
    if (usable(current)) return current.accessToken;
    let reply;
    try {
      reply = await freeeGrant(auth, { grant_type: 'refresh_token', refresh_token: auth.refreshToken });
      if (reply.company_id != null && String(reply.company_id) !== companyId) throw new Error('事業所が一致しません。' + reauth);
    } catch (e) {
      if (e instanceof CloudUnavailable) throw e;
      await writePrivate('freeeAuth', { ...auth, needsAuth: true }, { freeeEnabled: false });
      throw e;
    }
    // 旧リフレッシュトークンは使い切り。新しい値が永続化できるまで送信しない。
    await writePrivate('freeeAuth', { ...auth, refreshToken: reply.refresh_token });
    return cacheToken('freee', auth, reply);
  });
}

async function revoke(provider, token) {
  const url = provider === 'google' ? 'https://oauth2.googleapis.com/revoke' : FREEE_BASE + 'revoke';
  const res = await cloudFetch(url, { method: 'POST', body: new URLSearchParams({ token }),
    signal: AbortSignal.timeout(15000) });
  return res.ok;
}

async function disconnectCloud(provider) {
  if (!Object.hasOwn(CLOUD_HOSTS, provider)) throw new Error('不明な接続先です');
  const name = provider + 'Auth';
  const auth = await readPrivate(name);
  await chrome.storage.local.set({ [enabledKey(provider)]: false });
  let revoked = false;
  try {
    await requirePermission(provider);
    const t = await sessionToken(provider, auth);
    if (provider === 'google' && auth?.accountId) {
      let token = t?.accessToken;
      if (!token || t.expiresAt <= Date.now()) {
        const grant = await googleGrant(auth.clientId, false, auth.account);
        if (grant.accountId !== auth.accountId) throw new Error(reauth);
        token = grant.reply.access_token;
      }
      revoked = await revoke(provider, token);
    } else if (auth?.refreshToken) {
      const tokens = [auth.refreshToken];
      if (t?.accessToken && t.expiresAt > Date.now()) tokens.push(t.accessToken);
      const results = await Promise.allSettled(tokens.map(token => revoke(provider, token)));
      revoked = results.every(r => r.status === 'fulfilled' && r.value);
    }
  } catch { /* 通信不可でも端末の資格情報は消せるようにする。 */ }
  await chrome.storage.session.remove([provider + 'Token', provider + 'TokenAlt']);
  await chrome.storage.local.remove(name);
  await chrome.permissions.remove(CLOUD_HOSTS[provider]).catch(() => {});
  return { revoked };
}
