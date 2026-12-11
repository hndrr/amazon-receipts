# 開発

```
node --test tests/*.test.mjs
node scripts/package.mjs
```

テストで見ているもの:

- Google Drive・freee への送信（cloud.js）
- manifest と zip の中身のずれ

通信は偽物に差し替えていて、実際の Google・freee・Amazon にはつなぎません。

## 拡張機能の権限

Google Drive と freee との連携は任意です。

| 権限 | 用途 |
| --- | --- |
| `https://www.amazon.co.jp/*` | 注文履歴・領収書・請求書を読み込むため |
| `downloads` | PDF を保存するため |
| `debugger` | 表示した領収書を PDF にするため（Chrome の印刷機能を使う）。保存中はブラウザ上部にデバッグ中の表示が出ます |
| `identity` | Google・freee との連携に必要な OAuth 認証 |
| `storage` | Google・freee の設定と接続情報を保存するため |
| `https://www.googleapis.com/*` | Google Drive の保存先フォルダの作成と PDF のアップロード |
| `https://accounts.secure.freee.co.jp/*` | freee への接続に必要なアクセストークンの取得と更新 |
| `https://api.freee.co.jp/*` | freee の事業所一覧の取得とファイルボックスへの PDF のアップロード |
