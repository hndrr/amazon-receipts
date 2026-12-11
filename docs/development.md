# 開発

```
node --test tests/*.test.mjs
node scripts/package.mjs
```

テストで見ているもの:

- Google Drive・freee への送信（cloud.js）
- manifest と zip の中身のずれ

通信は偽物に差し替えていて、実際の Google・freee・Amazon にはつなぎません。

## 使う権限

| 権限 | 理由 |
| --- | --- |
| `https://www.amazon.co.jp/*` | 注文履歴・領収書・請求書を読み込むため |
| `downloads` | PDF を保存するため |
| `debugger` | 表示した領収書を PDF にするため（Chrome の印刷機能を使う）。保存中はブラウザ上部にデバッグ中の表示が出ます |
| `identity` | Google・freee に接続するため（使うときだけ） |
| `storage` | Google・freee の設定と接続情報を保存するため |
| `https://www.googleapis.com/*` | Google Drive に送るため（使うときだけ） |
| `https://accounts.secure.freee.co.jp/*`、`https://api.freee.co.jp/*` | freee に接続して送るため（使うときだけ） |
