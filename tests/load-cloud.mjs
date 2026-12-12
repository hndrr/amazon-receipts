// cloud.js をテスト用の chrome と fetch の偽物と一緒に読み込む
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SOURCE = readFileSync(new URL('../cloud.js', import.meta.url), 'utf8');
export const REDIRECT = 'https://emekepdcbjmfnafhpcabdgjcihhbkjod.chromiumapp.org/';

export function loadCloud({ settings = {}, store = {}, routes = [], authFlow } = {}) {
  const data = { ...settings, ...store };
  const calls = [];
  const flows = [];
  const fetch = async (url, init = {}) => {
    const u = String(url);
    calls.push({ url: u, init });
    const route = routes.find(r => (typeof r.match === 'string' ? u.startsWith(r.match) : r.match.test(u)) && (!r.method || r.method === (init.method || 'GET')));
    if (!route) throw new Error(`想定外の通信: ${init.method || 'GET'} ${u}`);
    const body = typeof route.body === 'function' ? await route.body(u, init, calls) : route.body;
    const status = route.status || 200;
    return new Response(typeof body === 'string' ? body : JSON.stringify(body ?? {}), { status, headers: { 'Content-Type': 'application/json' } });
  };
  const chrome = {
    storage: {
      local: {
        async get(keys) {
          const list = typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys || data);
          return Object.fromEntries(list.filter(k => k in data).map(k => [k, structuredClone(data[k])]));
        },
        async set(obj) { Object.assign(data, structuredClone(obj)); },
        async remove(keys) {
          for (const key of Array.isArray(keys) ? keys : [keys]) delete data[key];
        },
      },
    },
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
    chrome, fetch, console, URL, URLSearchParams, Blob, FormData, Response, TextEncoder,
    crypto: globalThis.crypto, atob, btoa, Date, structuredClone,
  });
  vm.runInContext(SOURCE, context, { filename: 'cloud.js' });
  return { cloud: context, data, calls, flows };
}

export const pdf = () => new Blob([new TextEncoder().encode('%PDF-1.7')], { type: 'application/pdf' });
