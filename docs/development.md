# 開発

```
node --test tests/*.test.mjs
node scripts/package.mjs
```

Node.js 22以降と `zip` を使います。配布物は `release/amazon-receipts-v<バージョン>.zip` に作成します。

テストではPDF・CSV・端末保存、OAuth応答の検証、アカウントと事業所の固定、同時更新、失効、重複防止、旧設定の移行、暗号文の破損、配布ファイルの一覧を確認します。通信とChrome APIはモックに置き換え、暗号処理にはWeb Crypto APIを使います。実データや実際の認証情報をテストに使わないでください。

## 認証情報の管理

`vault.js` がインストールごとに抽出不可のAES-256-GCM鍵を生成し、IndexedDBに保存します。暗号化ごとに96ビットの乱数をIVとして生成します。追加認証データにはバージョンと保存項目名を含め、暗号文の差し替えを検出します。[Web Crypto API](https://www.w3.org/TR/webcrypto-1/)を参照してください。

- `chrome.storage.local` に保存する暗号文はGoogleの接続情報、freeeの接続情報、freeeの送信履歴の3種類です。接続情報にはClient ID、アカウントまたは事業所の識別情報、freeeのClient Secretとリフレッシュトークンが含まれます。保存先のオン・オフやDriveフォルダ名は通常の設定として扱います。
- アクセストークンは `chrome.storage.session` に置きます。サービスワーカー停止後も使えますが、ブラウザの終了や拡張機能の再読み込みで消えます。両ストレージのアクセスは [TRUSTED_CONTEXTS](https://developer.chrome.com/docs/extensions/reference/api/storage) に制限します。設定画面には接続状態、送信先、接続ごとに生成する確認用IDを返します。
- 自動復号のため、鍵と暗号文は同じブラウザプロファイル内に存在します。プロファイル全体、実行中の端末や拡張機能自体を侵害された場合、鍵を使った復号や送信時の読み取りを防ぎきれません。保存先にあるPDF、CSVも保護の対象外です。
- 復号に失敗したらクラウド送信を止めます。平文への切り替えや鍵の自動再生成は行いません。設定でリセットすると両方の接続情報と全事業所の送信履歴を削除します。手動での連携解除と重複送信に注意してください。

### v0.2.2からの移行

展開した拡張機能を上書きしてChromeを再起動したときに旧ワーカーが再利用されることがあるため、起動ファイルを `background.js` から `worker.js` に変更しました。拡張IDを決めるmanifestの `key` は維持します。

起動時に旧キーがあれば両方のクラウド保存をオフにし、クライアント情報と履歴を暗号化します。読み戻して復号し、元の値と一致したことを確認してから旧キーを削除します。旧トークンと旧送信先の事業所IDは引き継ぎません。端末の保存設定と親フォルダのハンドルは変更しません。

64 KiB以上の送信履歴は暗号化前にgzipで圧縮します。新旧の履歴が同時に `chrome.storage.local` に収まらないときは、暗号化した履歴をIndexedDBに一時保存し、復号して原本と照合した後で旧履歴を `null` に置き換えます。中断時はこの印をもとに移行を再開し、移行先の検証後に一時データを削除します。

### 認証と送信

両サービスとも `chrome.identity.launchWebAuthFlow` で毎回ランダムな `state` を発行し、返却先URLと合わせて照合します。接続後は保存をオフにして送信先を表示します。再接続前に開いた設定画面や、待機中の送信処理から新しい送信先が使われないように、確認用IDを照合します。

- Googleは `drive.file` だけを要求し、[Drive APIのabout.get](https://developers.google.com/workspace/drive/api/reference/rest/v3/about/get)で取得した `permissionId` を確認します。再起動後の保存時には非対話認証を試み、別アカウントなら送信を中止します。[トークンの失効](https://developers.google.com/identity/protocols/oauth2/web-server#tokenrevoke)は同じプロジェクトの他の認可にも影響する場合があります。
- freeeはPKCE（S256）と [prompt=select_company](https://developer.freee.co.jp/reference/select-company) を使います。所属事業所名の一覧を受け取る場合も、認可された `company_id` に一致する名前だけを保存します。事業所IDは画面から受け取りません。更新は直列化し、[新しいリフレッシュトークン](https://developer.freee.co.jp/reference/認可コード)を保存してから送信します。

利用者自身がOAuthアプリを登録するGitHub配布版を対象にしています。[GoogleのOAuthポリシー](https://developers.google.com/identity/protocols/oauth2/policies)や[freee API利用規約](https://app.secure.freee.co.jp/terms-freee-api.html)への完全な適合、利用者ごとのアプリ登録とChromeのリダイレクトURLを使った一般配布の可否は未確認です。

## 拡張機能の権限

必須のホスト権限はAmazon.co.jpのみです。PDF保存の要求は、対象の注文履歴ページの最上位フレームからだけ受け取ります。

| 権限 | 用途 |
| --- | --- |
| `https://www.amazon.co.jp/*` | 注文履歴・領収書・請求書を読み込むため |
| `downloads` | PDF を保存するため |
| `debugger` | 表示した領収書を PDF にするため（Chrome の印刷機能を使う）。保存中はブラウザ上部にデバッグ中の表示が出ます |
| `identity` | Google・freee との連携に必要な OAuth 認証 |
| `storage` | Google・freee の設定と接続情報を保存するため |

次のホスト権限はサービスごとに接続時に要求し、接続解除時に返します。

| 任意のホスト権限 | 用途 |
| --- | --- |
| `https://www.googleapis.com/*` | Googleアカウントの照合、Driveのフォルダ作成、重複確認、PDFの保存 |
| `https://oauth2.googleapis.com/*` | Googleトークンの失効 |
| `https://accounts.secure.freee.co.jp/*` | freeeのトークンの取得・更新・失効 |
| `https://api.freee.co.jp/*` | 事業所の確認、ファイルボックスへのPDFの保存 |
