# Google Drive・freee の接続とPDF保存の手順

この手順では、Amazon領収書ツール用の接続アプリを作り、実際のPDFを送って保存先で確認します。
画像は実環境で撮影し、アカウント情報・認証情報・注文情報をマスキングしたものです。

## 1. 拡張機能の設定画面を開く

Amazonの注文履歴に表示されるパネルの「保存先の設定」を押します。Chromeの拡張アイコンからも開けます。
初期状態では端末への保存だけが有効です。

![パネル内の保存先設定ボタン](screenshot.png)

設定画面では各サービスの「接続済み」「未接続」「認証の更新が必要」を確認できます。保存先のオン・オフと接続状態は別です。変更内容は「設定を保存」で反映し、接続解除は各サービスの欄で行います。

![親フォルダの選択と各サービスの接続状態](settings.png)

端末側の親フォルダは、初期値ではChromeのダウンロード先です。「変更」から任意の親フォルダを選べます。たとえばmacOSの「書類」やWindowsの「ドキュメント」内のフォルダを選んでも、その下の `amazon_receipts_年` という構成は維持します。Chromeがフォルダへのアクセス許可を表示した場合は内容を確認してください。選択後は「設定を保存」を押します。

フォルダへのアクセスが失効した場合は、設定画面で親フォルダを選び直します。保存時にアクセス許可のエラーが出た場合も、設定画面から選び直してください。

Google と freee の両方に、各サービスの「接続設定」に表示されたリダイレクトURLを登録します。
これは、Google・freeeで認可した結果をChromeから拡張機能へ返すためのURLです。先頭の文字列は拡張機能IDで、個人のアカウントIDではありません。このリポジトリの拡張機能IDを使う場合は次のURLです。末尾の `/` も含めます。

```text
https://emekepdcbjmfnafhpcabdgjcihhbkjod.chromiumapp.org/
```

## 2. Google Drive の接続アプリを作る

1. [Google Cloud コンソール](https://console.cloud.google.com/)で、専用のプロジェクトを作成します。プロジェクト名の例は `Amazon Receipts` です。
2. 作成したプロジェクトを選択し、Google Drive API を有効にします。
3. Google Auth Platform でアプリ名、サポート用メールアドレス、対象ユーザー、連絡先を設定します。
4. OAuth クライアントを「ウェブ アプリケーション」で作成し、承認済みのリダイレクト URI に上記URLを登録します。
5. 「Google Driveの接続設定」を開いてクライアントIDを入力し、Google Drive への保存をオンにして「Google に接続」を押します。

専用プロジェクトを選んだ直後の Google Auth Platform です。「開始」から基本情報を設定します。

![Google Auth Platform の初期画面](cloud-setup/02-google-project.png)

OAuth クライアントは「ウェブ アプリケーション」を選びます。「承認済みのリダイレクト URI」に拡張機能のURLを登録します。

![ウェブアプリ用 OAuth クライアントのリダイレクト URI 設定](cloud-setup/03-google-client-form.png)

この拡張機能は `drive.file` スコープを使います。作成したフォルダとファイルを対象にし、送り先は `Amazon領収書/年/月/` です。

Drive API の詳細画面で、ステータスが「有効」になっていることを確認します。

![Google Drive API が有効になった状態](cloud-setup/04-drive-api.png)

Google Auth Platform の「対象」が「テスト中」の場合は、使用するGoogleアカウントをテストユーザーへ登録します。
Google の認可画面でアカウントを選び、アクセスを許可したあと、拡張機能に「Google に接続しました」と表示されることを確認します。現行の設定画面ではGoogle Driveの欄に「接続済み」と表示されます。

公式資料: [OAuth クライアントの作成](https://developers.google.com/workspace/guides/create-credentials)

## 3. freee の接続アプリを作る

1. [freee の開発者向けアプリ一覧](https://app.secure.freee.co.jp/developers/applications)を開き、使用する事業所を選択します。
2. 新規アプリを追加し、自分の事業所で使う「プライベートアプリ」を選びます。アプリ名と概要を入力し、[デベロッパー規約](https://app.secure.freee.co.jp/terms-developers.html)・[API利用規約](https://app.secure.freee.co.jp/terms-freee-api.html)を確認して作成します。
3. コールバックURLに上記URLを登録します。
4. 「権限設定」で `[会計] 事業所` の参照と、`[会計] ファイルボックス` の参照・更新を選び、下書き保存します。
5. 「freeeの接続設定」を開き、発行された Client ID と Client Secret を入力します。
6. freee への送信をオンにして「freee に接続」を押し、認可画面に表示された権限を確認して許可します。
7. 「保存する事業所」を選び、「設定を保存」を押します。

アプリ作成時は、アプリの用途がわかる名前と概要を入力します。アプリタイプは後から変更できません。

![freee のプライベートアプリ作成フォーム](cloud-setup/06-freee-app-form.png)

基本情報にコールバックURLを登録します。Client ID と Client Secret は、この画面の下に発行されます。画像では認証情報が写る部分を除いています。

![freee のコールバック URL 設定](cloud-setup/07-freee-basic.png)

事業所一覧の取得に、事業所の参照権限を使います。

![freee の事業所参照権限](cloud-setup/08-freee-permissions.png)

freee の認可画面には、次の権限が表示されます。ファイルボックスの更新権限は、freee側では「追加・変更・削除」とまとめて表示されます。

- 事業所情報の参照
- ファイルボックスの参照
- ファイルボックスの追加・変更・削除
- あなた個人の情報の取得や所属事業所情報の取得

![freee のアプリ連携許可画面](cloud-setup/10-freee-authorize.png)

許可が完了すると、freeeの欄に「接続済み」と表示され、事業所を選べるようになります。選択した事業所を確認して「設定を保存」を押します。

Client Secret とアクセストークンは手順書や画像に掲載しません。

公式資料: [freee のアプリケーション作成](https://developer.freee.co.jp/startguide/starting-api)

## 4. PDFを保存する

1. Amazon の注文履歴を開いて、パネルで期間を選び「読み込み」を押します。
2. 必要に応じて月やキーワードで絞り込み、保存する注文にチェックを入れます。
3. 次の操作でPDFを保存します。

- **領収書**: 「領収書を表示」を押し、表示内容を確認して「1件ずつPDF保存」を押します。
- **明細書／適格請求書**: パネルの「適格請求書PDF」を押します。

有効にした保存先へPDFが送られます。パネルに表示される保存先と送信結果を確認してください。
Google Driveでは `Amazon領収書/年/月/`、freeeではファイルボックスを開きます。

複数件を保存した場合は、対象の各PDFについてファイル名と内容を確認します。拡張機能の送信結果にエラーが表示された場合は、その対象を確認してください。

Google DriveでPDFを開いた画面の例です。ブラウザ上部を除き、本文の氏名・住所・各番号にモザイクをかけています。

![Google Drive で開いた適格請求書の本文](cloud-setup/15-drive-pdf-opened.png)

freeeのファイル詳細では、PDF本文とページ数、発行元、金額などを確認します。発行日はfreeeの解析結果として表示される場合があります。アップロードした人の表示名はマスキングしています。

![freee に保存されたPDFの詳細情報](cloud-setup/17-freee-file-opened.png)

freee画面の「電子保存項目未入力」は、PDFのアップロードと別に項目の確認・確定が必要な状態です。PDFのアップロードだけでは電子保存項目の確定や取引登録は完了しません。

## 5. 関連リンク

### freee のアプリ設定・保存先

| 用途 | リンク |
| --- | --- |
| 接続アプリの作成・設定 | [開発者向けアプリ管理](https://app.secure.freee.co.jp/developers/applications) |
| 保存ファイルの確認 | [freee会計のファイルボックス](https://secure.freee.co.jp/receipts) |
| API利用の全体手順 | [freee API クイックスタート](https://developer.freee.co.jp/startguide) |
| アプリ登録 | [アプリケーションを作成する](https://developer.freee.co.jp/startguide/starting-api) |
| OAuth・アクセストークン | [アクセストークンを取得する](https://developer.freee.co.jp/startguide/getting-access-token) |
| API仕様 | [会計APIリファレンス](https://developer.freee.co.jp/reference/accounting) |
| プライベート／パブリックの区分 | [アプリについて](https://developer.freee.co.jp/reference/application-types) |
| 公開・事業所数の拡張 | [アプリ審査について](https://developer.freee.co.jp/reference/app-review-process) |

### freee の規約・ヘルプ

| 用途 | リンク |
| --- | --- |
| 開発者としての契約条件 | [freeeアプリストアデベロッパー規約](https://app.secure.freee.co.jp/terms-developers.html) |
| APIの利用条件 | [freee API利用規約](https://app.secure.freee.co.jp/terms-freee-api.html) |
| ファイルボックスの操作 | [ファイルの絞り込み・削除・無視・ダウンロード](https://support.freee.co.jp/hc/ja/articles/115005133903) |

### Google の設定・保存先

| 用途 | リンク |
| --- | --- |
| OAuthクライアントの管理 | [Google Auth Platform のクライアント](https://console.cloud.google.com/auth/clients) |
| Drive APIの有効化 | [Google Drive API ライブラリ](https://console.cloud.google.com/apis/library/drive.googleapis.com) |
| 保存ファイルの確認 | [Google Drive](https://drive.google.com/drive/my-drive) |
| OAuth設定の公式手順 | [OAuth クライアントの作成](https://developers.google.com/workspace/guides/create-credentials) |

### Chrome の端末保存

| 用途 | リンク |
| --- | --- |
| 親フォルダの選択とアクセス許可 | [File System Access API](https://developer.chrome.com/docs/capabilities/web-apis/file-system-access) |
| 標準のダウンロード先への保存 | [chrome.downloads API](https://developer.chrome.com/docs/extensions/reference/api/downloads) |
