// 外部への通信は一切行わない。暗号処理は本物の Web Crypto を使う。
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const files = ['cloud-permissions.js', 'vault.js', 'auth.js', 'cloud.js'];
export const REDIRECT = 'https://emekepdcbjmfnafhpcabdgjcihhbkjod.chromiumapp.org/';

function storageArea(data) {
  return {
    async setAccessLevel({ accessLevel }) { this.access = accessLevel; },
    async get(keys) {
      const list = typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys || data);
      return Object.fromEntries(list.filter(k => k in data).map(k => [k, structuredClone(data[k])]));
    },
    async set(obj) { Object.assign(data, structuredClone(obj)); },
    async remove(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys]) delete data[key];
    },
  };
}

export function loadCloud({ settings = {}, store = {}, keys = new Map(), routes = [], authFlow } = {}) {
  const data = { ...settings, ...store };
  const session = {};
  const calls = [], flows = [];
  const fetch = async (url, init = {}) => {
    const u = String(url);
    calls.push({ url: u, init });
    const route = routes.find(r => (typeof r.match === 'string' ? u.startsWith(r.match) : r.match.test(u)) && (!r.method || r.method === (init.method || 'GET')));
    if (!route) throw new Error(`想定外の通信: ${init.method || 'GET'} ${u}`);
    const body = typeof route.body === 'function' ? await route.body(u, init, calls) : route.body;
    return new Response(typeof body === 'string' ? body : JSON.stringify(body ?? {}), { status: route.status || 200, headers: { 'Content-Type': 'application/json' } });
  };
  const chrome = {
    storage: { local: storageArea(data), session: storageArea(session) },
    permissions: { async contains() { return true; }, async request() { return true; }, async remove() { return true; } },
    identity: {
      getRedirectURL: () => REDIRECT,
      async launchWebAuthFlow(opts) {
        flows.push(opts);
        if (!authFlow) throw new Error('認証画面は想定外');
        return authFlow(new URL(opts.url), opts);
      },
    },
  };
  const context = vm.createContext({
    chrome, fetch, console, URL, URLSearchParams, Blob, FormData, Response, TextEncoder, TextDecoder, AbortSignal,
    crypto: globalThis.crypto, atob, btoa, Date, structuredClone, CompressionStream, DecompressionStream,
  });
  for (const filename of files) {
    vm.runInContext(readFileSync(new URL('../' + filename, import.meta.url), 'utf8'), context, { filename });
  }
  context.keyStore = async fn => fn({
    get: name => ({ result: structuredClone(keys.get(name)) }),
    put: (value, name) => {
      keys.set(name, structuredClone(value));
      return { result: name };
    },
    add: (key, name) => {
      if (keys.has(name)) throw new Error('鍵が既にあります');
      keys.set(name, structuredClone(key));
      return { result: name };
    },
    delete: name => ({ result: keys.delete(name) }),
  }).result;
  return { cloud: context, data, session, keys, calls, flows };
}

// 旧テストの入力を、移行後に再接続・確認済みの状態として作る。
export async function loadConnected({ settings = {}, store = {}, ...options } = {}) {
  const { googleClientId, freeeClientId, freeeClientSecret, freeeCompanyId, ...prefs } = settings;
  const { googleToken, freeeToken, freeeSent } = store;
  const env = loadCloud({ settings: prefs, ...options });
  const { cloud, session } = env;
  if (googleToken || googleClientId) {
    await cloud.writePrivate('googleAuth', { binding: 'g', clientId: googleClientId || 'cid', accountId: 'account1', account: 'test@example.com' });
    if (googleToken) session.googleToken = { ...googleToken, binding: 'g' };
  }
  if (freeeCompanyId || freeeToken) {
    await cloud.writePrivate('freeeAuth', { binding: 'f', clientId: freeeClientId || 'fid', secret: freeeClientSecret || 'secret',
      companyId: freeeCompanyId || '123', refreshToken: freeeToken?.refreshToken || 'refresh' });
    if (freeeToken) session.freeeToken = { binding: 'f', accessToken: freeeToken.accessToken, expiresAt: freeeToken.expiresAt };
  }
  if (freeeSent) await cloud.writePrivate('sentHistory', freeeSent);
  return env;
}

export const pdf = () => new Blob([new TextEncoder().encode('%PDF-1.7')], { type: 'application/pdf' });
