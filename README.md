# Amazon領収書ツール

<!-- 本文は1文ごとに改行します。同じ段落では行末に「\」を付け、話題が変わるところで空行を入れます。 -->

amazon.co.jp の注文履歴ページに小さなパネルを出す Chrome 拡張です。

注文を期間や種別で絞り込んで、領収書と明細書／適格請求書をまとめて取り出せます。\
確定申告や経費精算の書類集め用です。

領収書の表示・PDF保存は、今開いている注文履歴ページの中で行います。

通信先は amazon.co.jp だけです（Google Drive・freee に送る設定をしたときを除く）。

> **[PDFの保存方法と保存先の設定（画像付きガイド）](docs/cloud-setup.md)**\
> 端末への保存、保存先フォルダの変更、Google Drive・freeeの接続方法を画面例で説明しています。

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

各権限の用途は [拡張機能の権限](docs/development.md#拡張機能の権限) を参照してください。

## 使い方

初期設定のまま端末にPDFを保存できます。\
[注文の選択からPDFの保存までを画像で見る](docs/cloud-setup.md#1-端末にpdfを保存する)

1. amazon.co.jp にサインインして、[注文履歴](https://www.amazon.co.jp/your-orders/orders) を開く
2. 右下のパネルで期間を選び、「読み込み」を押す
3. 絞り込んで、必要な注文にチェックを入れる
4. 次のどれかを押す
   - **領収書を表示**：領収書を並べて表示。そこから「まとめて印刷」か「1件ずつPDF保存」
   - **適格請求書PDF**：明細書／適格請求書のPDFをそのまま保存
   - **CSV**：表示中の注文の一覧を保存

11月の注文に絞り込んだパネル（サンプル）

<img src="docs/order-filter.png" alt="3件の注文のうち11月の2件を選択したパネル" width="386">

「領収書を表示」で選択した2件を並べた画面（サンプル）

<img src="docs/receipt-preview.png" alt="2件の領収書と、まとめて印刷・1件ずつPDF保存のボタン" width="720">

## 保存先とファイル名

初期設定では、Chromeのダウンロード先の `amazon_receipts_<年>/` に保存されます。

「書類」や「ドキュメント」などに保存するには、設定画面の「端末への保存」で[親フォルダを変更します](docs/cloud-setup.md#2-端末の親フォルダを変更する)。\
親フォルダを変えても、その下の `amazon_receipts_<年>/` という構成は共通です。

パネルの「保存先の設定」またはChromeの拡張アイコンから設定画面を開けます。

選んだフォルダに保存できないときは、[親フォルダのアクセス許可を確認してください](docs/cloud-setup.md#親フォルダに書き込めなくなったとき)。

| 種類 | ファイル名 |
| --- | --- |
| 領収書 | `YYYYMMDD_Amazon_<注文番号>_<金額>.pdf` |
| 明細書／適格請求書 | `YYYYMMDD_Amazon_<注文番号>_<金額>_適格請求書.pdf`（1注文に複数あるときは末尾に `_1`、`_2`） |

領収書ページが取れず注文詳細ページで代わりにしたものは、末尾に `_注文詳細` が付きます。

## Google Drive・freee への保存

「保存先の設定」で利用するサービスに接続し、保存先を選んで「設定を保存」を押します。\
端末にも同時に保存できます。

| 接続手順（画像付き） | PDFの保存先 |
| --- | --- |
| [Google Driveに接続する](docs/cloud-setup.md#google-driveに接続する) | マイドライブの `Amazon領収書/年/月/`（初期設定） |
| [freeeに接続する](docs/cloud-setup.md#freeeに接続する) | 選択した事業所のファイルボックス |

[接続用アプリに登録するURL](docs/cloud-setup.md#接続用アプリに登録するurl) ・ [保存したPDFの確認方法](docs/cloud-setup.md#4-google-drivefreeeに保存したpdfを開く) ・ [公式資料と利用規約](docs/cloud-setup.md#5-関連リンク)

## 電子帳簿保存法について

本ツールは、電子取引データとして保存する領収書・請求書の取得を補助するものです。\
電子帳簿保存法の保存要件（改ざん防止や検索要件など）を満たすことは保証しません。

要件は国税庁の資料で確認してください。

- [電子帳簿等保存制度特設サイト（国税庁）](https://www.nta.go.jp/law/joho-zeikaishaku/sonota/jirei/tokusetsu/index.htm)
- [電子帳簿保存法一問一答【電子取引関係】](https://www.nta.go.jp/law/joho-zeikaishaku/sonota/jirei/07denshi/02.htm)

## AIエージェントでfreeeの証憑を整理する（任意）

[amazon-freee-bookkeeping](.agents/skills/amazon-freee-bookkeeping/SKILL.md) で、Amazonの証憑をfreeeの既存取引に添付できます。\
保存済みのPDFをもとに、[電子保存項目やインボイス情報の確認・入力](.agents/skills/amazon-freee-bookkeeping/references/invoice.md) だけを頼むこともできます。

```sh
npx skills add hndrr/amazon-receipts --skill amazon-freee-bookkeeping -g
```

コマンドを実行したら、スキルを使うエージェントを選んでください。

`-g` を付けると、複数のプロジェクトで使えます。\
現在のプロジェクトだけで使う場合は `-g` を外してください。

Amazonの注文履歴とfreeeの対象事業所にアクセスできるエージェントに、次のように依頼します。

> amazon-freee-bookkeeping を使って、今年のAmazonの領収書と適格請求書をfreeeに保存してください。\
> 既存取引と照合し、添付する前に候補を見せてください。

保存済みの証憑に入力する場合の依頼例です。

> amazon-freee-bookkeeping で、今年のAmazonの証憑とfreeeの入力内容を照合してください。\
> 発行日・金額・登録番号・適格区分などの変更前後を見せて、承認した分だけ入力してください。

## 注意

- 対応サイトは Amazon.co.jp のみです。
- Amazon の画面が変わると動かなくなることがあります。
- マーケットプレイスの出品者が発行する請求書は、Amazon の画面から依頼が必要なものがあり、その場合は保存されません。
- Amazon、Amazon.co.jp は Amazon.com, Inc. またはその関連会社の商標です。

## 開発

macOS 上で Node.js を使って開発・テストしています。\
テストの実行方法と配布用 ZIP の作成手順は [開発ドキュメント](docs/development.md) にまとめています。

## 免責事項

- 本ツールは個人が作成したもので、Amazon とは関係ありません。
- 取得した領収書・請求書の内容が正しいこと、及び電子帳簿保存法その他の法令上の要件を満たすことは保証しません。\
  内容は Amazon の画面で確認してください。
- 本ツールの利用により生じたいかなる損害についても、作成者は責任を負いません。
- 税務上の判断は、最新の法令及び国税庁の公表資料を確認のうえ、必要に応じて税理士等の専門家に相談してください。

## 謝辞

注文履歴の絞り込みと領収書の一括表示・印刷は、[アマゾン注文履歴フィルタ (amzOrderHistoryFilter)](https://github.com/furyutei/amzOrderHistoryFilter) を参考にしました。\
ソースコードを公開してくださった風柳さんに感謝します。

## ライセンス

[MIT License](LICENSE)
