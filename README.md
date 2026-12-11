# Amazon領収書ツール

amazon.co.jp の注文履歴ページに小さなパネルを出す Chrome 拡張です。

注文を期間や種別で絞り込んで、領収書と明細書／適格請求書をまとめて取り出せます。確定申告や経費精算の書類集め用です。

別タブは開かず、今開いている注文履歴ページの中だけで動きます。

通信先は amazon.co.jp だけです（Google Drive・freee に送る設定をしたときを除く）。

<img src="docs/screenshot.png" alt="Amazon領収書ツールのパネル" width="360">

## できること

- 年ごと、または過去3か月分の注文をまとめて読み込む
- 月、デジタル／デジタル以外、予約分、合計0円、お届け先、キーワード（除外もできる）で絞り込む
- 選んだ注文の領収書を1画面に並べて表示し、まとめて印刷する
- 領収書を注文ごとにPDFで保存する
- Amazonが発行した明細書／適格請求書のPDFをまとめて保存する
- 注文一覧をCSVで書き出す

## インストール

Chrome ウェブストアには出していません。

1. [Releases](../../releases) から最新の zip をダウンロードして展開する（または `git clone`）
2. Chrome で `chrome://extensions` を開く
3. 右上の「デベロッパー モード」をオンにする
4. 「パッケージ化されていない拡張機能を読み込む」で、展開したフォルダを選ぶ

## 使い方

1. amazon.co.jp にサインインして、[注文履歴](https://www.amazon.co.jp/your-orders/orders) を開く
2. 右下のパネルで期間を選び、「読み込み」を押す
3. 絞り込んで、必要な注文にチェックを入れる
4. 次のどれかを押す
   - **領収書を表示**：領収書を並べて表示。そこから「まとめて印刷」か「1件ずつPDF保存」
   - **適格請求書PDF**：明細書／適格請求書のPDFをそのまま保存
   - **CSV**：表示中の注文の一覧を保存

## 保存先とファイル名

ダウンロードフォルダの `amazon_receipts_<年>/` に保存されます。

| 種類 | ファイル名 |
| --- | --- |
| 領収書 | `YYYYMMDD_Amazon_<注文番号>_<金額>.pdf` |
| 明細書／適格請求書 | `YYYYMMDD_Amazon_<注文番号>_<金額>_適格請求書.pdf`（1注文に複数あるときは末尾に `_1`、`_2`） |

領収書ページが取れず注文詳細ページで代わりにしたものは、末尾に `_注文詳細` が付きます。

## Google Drive・freee にも送る（任意）

保存したPDFを Google Drive と freee ファイルボックスに入れられます。

拡張の「オプション」画面で、保存先をそれぞれオン・オフします。

- ダウンロードフォルダ（初期状態はこれだけオン）
- Google Drive
- freee

ダウンロードフォルダをオフにすると、PCには残さず Drive・freee にだけ入れます。

どちらも自分で作った接続用アプリ（OAuth クライアント）を使います。リダイレクトURLは、オプション画面に出ている次のURLです。

```
https://emekepdcbjmfnafhpcabdgjcihhbkjod.chromiumapp.org/
```

**Google Drive**

1. Google Cloud でプロジェクトを作り、Google Drive API を有効にする
2. 「OAuth クライアント ID」を種類「ウェブ アプリケーション」で作り、承認済みのリダイレクト URI に上のURLを入れる
3. オプション画面にクライアントIDを入れて「Google に接続」

- 送り先は `<フォルダ名>/<年>/<月>/` です（初期値は `Amazon領収書`）。
- 権限を「この拡張で作ったファイルだけ」（drive.file）にしているので、もとからあるフォルダには入れられません。
- 同じ名前のファイルがあれば送りません。

**freee**

1. freee アプリストアの開発者ページでアプリを作り、コールバックURLに上のURLを入れ、ファイルボックスの書き込みを許可する
2. オプション画面に Client ID と Client Secret を入れて「freee に接続」し、事業所を選ぶ

- 日付・金額・取引先（Amazon）・種類（領収書か適格請求書）を付けて送ります。
- 請求書には発行日を付けません（ファイル名の日付は注文日のため）。
- 1注文に請求書が複数あるときは、金額も付けません。
- Amazon から取り直した中身が PDF でないとき（サインインが切れているときなど）は送りません。
- 一度送ったファイルは送りません。
- freee のプランによってはファイルボックスに入れられる数に上限があります（スターターは月5件）。

送れなかったときはパネルに理由が出ます。

ダウンロードフォルダをオフにしていて、Drive にも freee にも入らなかったときは「保存できなかったもの」に出ます。

## 電子帳簿保存法について

本ツールは、電子取引データとして保存する領収書・請求書の取得を補助するものです。電子帳簿保存法の保存要件（改ざん防止や検索要件など）を満たすことは保証しません。要件は国税庁の資料で確認してください。

- [電子帳簿等保存制度特設サイト（国税庁）](https://www.nta.go.jp/law/joho-zeikaishaku/sonota/jirei/tokusetsu/index.htm)
- [電子帳簿保存法一問一答【電子取引関係】](https://www.nta.go.jp/law/joho-zeikaishaku/sonota/jirei/07denshi/02.htm)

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

## 注意

- amazon.co.jp 専用です。ほかの国の Amazon では動きません。
- Amazon の画面が変わると動かなくなることがあります。
- マーケットプレイスの出品者が発行する請求書は、Amazon の画面から依頼が必要なものがあり、その場合は保存されません。
- Amazon、Amazon.co.jp は Amazon.com, Inc. またはその関連会社の商標です。

## 開発

```
node --test tests/*.test.mjs
node scripts/package.mjs
```

テストで見ているもの:

- Google Drive・freee への送信（cloud.js）
- manifest と zip の中身のずれ

通信は偽物に差し替えていて、実際の Google・freee・Amazon にはつなぎません。

## 免責事項

- 本ツールは個人が作成したもので、Amazon とは関係ありません。
- 取得した領収書・請求書の内容が正しいこと、及び電子帳簿保存法その他の法令上の要件を満たすことは保証しません。内容は Amazon の画面で確認してください。
- 本ツールの利用により生じたいかなる損害についても、作成者は責任を負いません。
- 税務上の判断は、最新の法令及び国税庁の公表資料を確認のうえ、必要に応じて税理士等の専門家に相談してください。

## 謝辞

風柳さんの [amzOrderHistoryFilter](https://github.com/furyutei/amzOrderHistoryFilter) を参考にしました。ありがとうございます。

## ライセンス

[MIT License](LICENSE)
