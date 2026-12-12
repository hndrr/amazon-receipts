# PDFの保存方法と保存先の設定

初期設定のまま、PDFを端末に保存できます。Google Drive・freeeへの接続は任意です。

## 1. 端末にPDFを保存する

1. Amazonにサインインして、[注文履歴](https://www.amazon.co.jp/your-orders/orders)を開きます。
2. パネルで期間を選び、「読み込み」を押します。
3. 必要に応じて月やキーワードで絞り込み、保存する注文にチェックを入れます。

![注文履歴に表示されるパネル](screenshot.png)

書類の種類に応じて、次の操作でPDFを保存します。

- **領収書** は「領収書を表示」を押し、内容を確認して「1件ずつPDF保存」を押します。
- **明細書や適格請求書など** は「請求書類PDF」を押します。

![領収書を表示した画面（サンプル）](receipt-preview.png)

PDFは、Chromeのダウンロード先にある `amazon_receipts_<年>/` に保存されます。
たとえば2026年の注文は `amazon_receipts_2026/` に入ります。

## 2. 端末の親フォルダを変更する

1. 「保存先の設定」で「PDFを端末に保存する」をオンにします。
2. 保存先の一覧から「別のフォルダを選ぶ…」または「Chromeのダウンロード先」を選びます。
3. 「設定を保存」を押します。

![端末の保存先を選ぶ設定画面](settings.png)

選んだフォルダの下に `amazon_receipts_<年>/` を作って保存します。

### 親フォルダに書き込めなくなったとき

「アクセスを許可」が表示されたら、押して書き込みを許可します。許可できない場合はフォルダを選び直し、「設定を保存」を押してください。

## 3. Google Drive・freeeを保存先に追加する（任意）

使うサービスごとに、ご自身で専用の接続用アプリを作ります。利用者ごとにアプリを作る方式での一般配布については、各社の許諾を確認できていません。

接続すると、アカウントや事業所の下に保存のチェック欄が表示されます。送信先を確認してチェックを入れ、「設定を保存」を押してください。接続しただけではPDFは送信されません。

![架空のアカウントと事業所を接続し、両方への保存をオンにした例](cloud-setup/connected.png)

### 接続用アプリに登録するURL

接続するサービスのアプリに、設定画面の「接続設定」に表示されたリダイレクトURLを登録します。
これは、Google・freeeで認可した結果をChromeから拡張機能へ返すためのURLです。先頭の文字列は拡張機能IDで、個人のアカウントIDではありません。このリポジトリの拡張機能IDを使う場合は次のURLです。末尾の `/` も含めます。

```text
https://emekepdcbjmfnafhpcabdgjcihhbkjod.chromiumapp.org/
```

### Google Driveに接続する

1. [Google Cloud コンソール](https://console.cloud.google.com/)で、専用のプロジェクトを作成します。プロジェクト名の例は `Amazon Receipts` です。
2. 作成したプロジェクトを選択し、Google Drive API を有効にします。
3. Google Auth Platform でアプリ名、サポート用メールアドレス、対象ユーザー、連絡先を設定します。
4. OAuth クライアントを「ウェブ アプリケーション」で作成し、承認済みのリダイレクト URI に[拡張機能のリダイレクトURL](#接続用アプリに登録するurl)を登録します。
5. Google Drive欄の接続設定にクライアントIDを入力します。「Google に接続」を押します。ChromeでDrive APIとトークン失効用の通信を許可します。

専用プロジェクトを選んだ直後の Google Auth Platform です。「開始」から基本情報を設定します。

![Google Auth Platform の初期画面](cloud-setup/02-google-project.png)

OAuth クライアントは「ウェブ アプリケーション」を選びます。「承認済みのリダイレクト URI」に拡張機能のURLを登録します。

![ウェブアプリ用 OAuth クライアントのリダイレクト URI 設定](cloud-setup/03-google-client-form.png)

この拡張機能は `drive.file` 権限で、マイドライブに `Amazon領収書/年/月/` を作成します。\
「保存先フォルダ名」は変更できますが、既存のフォルダを保存先に選ぶことはできません。

Drive API の詳細画面で、ステータスが「有効」になっていることを確認します。

![Google Drive API が有効になった状態](cloud-setup/04-drive-api.png)

Google Auth Platform の「対象」が「テスト中」の場合は、使用するGoogleアカウントをテストユーザーへ登録します。
Googleの認可画面でアカウントを選び、アクセスを許可します。設定画面のGoogle Drive欄でアカウントを確認し、「Google Driveに保存する」をオンにして「設定を保存」を押します。

Chromeを再起動しても「連携済み」と表示され、次の保存時に自動認証を試みます。「再接続が必要」と表示されたら、Googleに再接続して保存をオンにし、「設定を保存」を押してください。

公式資料: [OAuth クライアントの作成](https://developers.google.com/workspace/guides/create-credentials)

### freeeに接続する

freee会計の個人向けスタータープランでは、ファイルボックスへのアップロードは**月5枚まで**です。\
[プラン別のアップロード上限（freee公式ヘルプ）](https://support.freee.co.jp/hc/ja/articles/203309560)

1. [freee の開発者向けアプリ一覧](https://app.secure.freee.co.jp/developers/applications)を開き、使用する事業所を選択します。
2. 新規アプリを追加し、自分の事業所で使う「プライベートアプリ」を選びます。アプリ名と概要を入力し、[デベロッパー規約](https://app.secure.freee.co.jp/terms-developers.html)・[API利用規約](https://app.secure.freee.co.jp/terms-freee-api.html)を確認して作成します。
3. コールバックURLに[拡張機能のリダイレクトURL](#接続用アプリに登録するurl)を登録します。
4. 「権限設定」で `[会計] 事業所` の参照と、`[会計] ファイルボックス` の参照・更新を選び、下書き保存します。
5. freee欄の接続設定に、発行された Client ID と Client Secret を入力します。
6. 「freee に接続」を押します。Chromeでfreeeの認証と会計APIへの通信を許可します。
7. **freeeの認可画面で送信先の1事業所を選択**し、権限を確認して許可します。所属する事業所が1つの場合、選択画面は省略されます。設定画面で事業所名とIDを確認し、「freeeのファイルボックスに保存する」をオンにして「設定を保存」を押します。

アプリ作成時は、アプリの用途がわかる名前と概要を入力します。アプリタイプは後から変更できません。

![freee のプライベートアプリ作成フォーム](cloud-setup/06-freee-app-form.png)

基本情報にコールバックURLを登録します。Client ID と Client Secret は、この画面の下に発行されます。画像では認証情報が写る部分を除いています。

![freee のコールバック URL 設定](cloud-setup/07-freee-basic.png)

認可した事業所の名前とIDを確認するために、事業所の参照権限を使います。

![freee の事業所参照権限](cloud-setup/08-freee-permissions.png)

freee の認可画面には、次の権限が表示されます。ファイルボックスの更新権限は、freee側では「追加・変更・削除」とまとめて表示されます。

- 事業所情報の参照
- ファイルボックスの参照
- ファイルボックスの追加・変更・削除
- あなた個人の情報の取得や所属事業所情報の取得

事業所を変更するときは「freee に再接続」を押して、[認可画面で事業所を選び直します](https://developer.freee.co.jp/reference/select-company)。再接続後は保存がオフに戻ります。送信先を確認してから再びオンにしてください。

[freeeに保存した領収書の画面を見る](#freeeで領収書を確認する)

公式資料: [freee のアプリケーション作成](https://developer.freee.co.jp/startguide/starting-api)

### 保存をやめるとき・接続を解除するとき

- 一時的に送信を止めるには、保存をオフにして「設定を保存」を押します。接続情報は残ります。
- 「接続を解除」を押すと、そのサービスのトークンの失効を試み、端末内の接続情報を削除します。Googleでは同じGoogle Cloudプロジェクト内の他のアプリの認可に影響する場合があります。
- 失効を確認できなかったときは、[Google アカウントの接続管理](https://myaccount.google.com/connections)または[freeeアプリストア](https://app.secure.freee.co.jp/)の「マイアプリ」で該当の連携を解除してください。保存済みのPDFや自分で作成したアプリは残ります。
- freeeの履歴だけを消すには「送信履歴を削除」を押します。全事業所の履歴が消え、次の保存時に同じPDFを再送する場合があります。

接続情報を復号できない場合は、クラウドへの送信が止まります。「接続情報と送信履歴をリセット」を使うと、両方の接続情報と全事業所の送信履歴が消えます。各サービス側の連携も解除し、必要な接続情報を再入力してください。再送前にファイルボックスを確認してください。

## 4. Google Drive・freeeに保存したPDFを開く

領収書は「領収書を表示」から「1件ずつPDF保存」を押すと、選んだ保存先に送信されます。\
端末に書き込めなかった場合も、オンにしたGoogle Drive・freeeへの送信は続きます。

- **Google Drive**: `Amazon領収書/年/月/` を開きます。フォルダ名を変更した場合は、設定した名前のフォルダを開きます。
- **freee**: [ファイルボックス](https://secure.freee.co.jp/receipts)を開きます。

freeeには事業所ID、PDF、検索用のメモ（拡張子を除いたファイル名）を送ります。
拡張機能は発行元・発行日・適格区分・登録番号を指定しません。
freeeの読み取り結果や取引からの転記が表示されている場合も、PDFの記載と照らし合わせてください。

### freeeで領収書を確認する

ファイルボックスで `YYYYMMDD_Amazon_<注文番号>_<金額>.pdf` を開きます。\
PDFの見出しが「領収書」になっていることを確かめ、商品と「ご請求額」を確認します。

末尾が `_注文詳細.pdf` のファイルは、領収書を取得できなかったときに保存した注文詳細です。領収書と区別してください。

![freeeで開いたAmazonの領収書。商品写真とご請求額が表示されている](cloud-setup/freee-receipt.png)

拡張機能は、見出しが「領収書」で注文番号が一致するとき、書類の種類に「領収書」を指定します。
本文の「ご請求額」を一つだけ読み取れた場合は、0円でもその金額を送ります。注文詳細ではどちらも指定しません。

「データ詳細」で書類の種類、発行元、発行日、金額をPDFと照合してください。
ファイル名の日付は注文日です。領収書を表示した後のファイル名とCSVには、最初に読み取れた「ご請求額」を使います。
「ご請求額」が複数ある場合や、直前の文字とつながっている場合は、freeeの金額欄を指定しません。
請求額を読み取れないときは注文合計を使い、合計も取得できないときはファイル名に `0` を入れます。どちらもfreeeの金額欄には転記しません。

下の画像は、取引に添付した後の画面です。発行日と金額には「取引内の情報から転記」と表示されています。

![freeeのデータ詳細で書類の種類が「領収書」と表示された例](cloud-setup/freee-receipt-details.png)

### 明細書／適格請求書を確認する

「請求書類PDF」で保存したファイルの末尾には `_請求書類` が付きます。
同じ注文に複数ある場合は `_請求書類_1`、`_請求書類_2` のように連番が付きます。

明細書や返還請求書が含まれることもあります。旧版の `_適格請求書` というファイル名でも、種類はPDFの本文で確認してください。
拡張機能はダウンロードしたPDFの書類の種類や金額をfreeeに指定しません。分割分のファイル名にも注文全体の金額が入るため、各PDFの発行元・発行日・金額を確認します。

Google Driveで開いた、上の領収書と同じ注文の適格請求書です。

![Google Driveで開いた適格請求書の本文](cloud-setup/15-drive-pdf-opened.png)

次の画像は、freeeの「データ詳細」で「書類の種類」が「請求書」になっている例です。

![freeeのデータ詳細で書類の種類が「請求書」と表示された例](cloud-setup/17-freee-file-opened.png)

### freeeで「電子保存項目未入力」と表示されたら

「データ詳細」の「電子保存情報」で「編集」を押し、PDFで確認した発行元・発行日・金額を入力して保存します。
書類の種類や適格区分、登録番号は「インボイス情報」で確認します。PDFの保存だけでは取引は登録されません。

項目の確認・入力や既存取引への添付には、[任意のAgent Skill](../README.md#aiエージェントでfreeeの取引にpdfを添付する任意)も使えます。拡張機能からAIサービスへ注文情報を送ることはありません。

### PDFが見つからないとき

パネルに「一部の保存先で失敗」と表示されたら、保存できた場所と失敗の理由を確認してください。\
どこにも保存できなかった注文は「保存できなかったもの」に表示されます。

明細書・適格請求書の取得時にAmazonからPDF以外の内容が返ると、そのファイルはGoogle Drive・freeeに送信しません。\
「PDF ではない内容が返ってきました」と表示されたら、Amazonのサインイン状態を確認し、もう一度保存してください。

### 同じファイルをもう一度保存するとき

ポイントやギフト券を使った注文では、「注文合計」と「ご請求額」が異なることがあります。\
ファイル名の金額だけが変わっても、Google Drive・freeeには再送しません。

拡張機能はファイル名の注文日・注文番号・書類の種類・連番を照合します。\
同じ注文でも、領収書・注文詳細・請求書類は別々に送信します。連番が異なる請求書類も区別します。
Google Driveとfreeeでは、旧版の `_適格請求書` と現在の `_請求書類` を同じ種類として照合します。

- **端末** では、金額や末尾の表記が変わると別名で保存され、以前のPDFも残ります。
- **Google Drive** では、保存先の `年/月/` フォルダ内のファイル名を照合します。\
  一覧を取得できなかった場合は、重複を防ぐためDriveへの送信を中止します。
- **freee** では、拡張機能が事業所ごとに記録した送信履歴と照合します。\
  freee側でPDFを削除したり、拡張機能で接続を解除したりしても、履歴が残っている間は再送しません。\
  登録済みの項目は自動で変わりません。修正が必要な場合は、[ファイルボックス](https://secure.freee.co.jp/receipts)で該当するPDFの「データ詳細」を開いてください。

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
