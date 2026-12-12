// 設定画面の権限要求とサービスワーカーの権限確認で共用する。
const CLOUD_HOSTS = {
  google: { origins: ['https://www.googleapis.com/*', 'https://oauth2.googleapis.com/*'] },
  freee: { origins: ['https://accounts.secure.freee.co.jp/*', 'https://api.freee.co.jp/*'] },
};
