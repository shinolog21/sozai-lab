# 素材ラボ

記事素材を端末内だけでサッと加工するWebアプリ(PWA)。画像・動画は外部にアップロードされません。

- 公開URL: https://shinolog21.github.io/sozai-lab/
- 機能:
  - **動画→GIF生成** — 範囲指定・幅/fps設定・実サイズ表示
  - **モザイク** — 矩形・ブラシ × モザイク・黒塗り、Undo/Redo、ピンチズーム
  - **コラージュ** — テンプレート11種(2〜12枚)、セル内ドラッグ/ピンチで構図調整、比率・余白・背景・角丸
  - **注釈** — 矢印・直線・四角・楕円・文字・番号バッジ(オブジェクト式: 後から選択して移動・変形・打ち直し・削除)、ピンチズーム、**PDF対応**(ページ送り・注釈焼き込みPDF書き出し)
  - **変換・圧縮** — 画像・PDFをまとめてリサイズ・形式変換(JPEG/PNG/WebP対応環境)・品質指定、PDF→ページ画像化
  - **PDF** — 結合・分割(ページサムネイルから選択抽出)・圧縮(軽量化/画像化の2モード)
- 対応: iPad Safari / PC Chrome・Edge・Safari。マウス・指・Apple Pencil対応(Pointer Events)

## 構成

```
index.html        1ページ構成(ハッシュルーターでホーム/GIF/モザイクを切替)
css/style.css     寒色系トークン(ライト/ダーク自動切替)
js/app.js         ルーター・SW登録
js/gif.js         動画→GIFツール
js/mosaic.js      モザイクツール
js/collage.js     コラージュツール
js/annotate.js    注釈ツール(オブジェクト式)
js/viewzoom.js    ピンチズーム/パン共通基盤(モザイク・注釈で共用)
js/convert.js     変換・圧縮ツール
js/pdftool.js     PDFツール(結合・分割・圧縮)
js/pdfvendor.js   pdf.js/pdf-libの遅延ローダー
vendor/           pdf.js(Apache-2.0)・pdf-lib(MIT)を同梱。PDF機能を開いた時だけ読み込む
js/gifenc.js      自前GIFエンコーダ(LZW・メディアンカット減色・ストリーミング書き出し)
js/ui.js          共通UI(トースト・保存・セグメント等)
sw.js             Service Worker(キャッシュファースト・オフライン対応)
manifest.json     PWAマニフェスト
tools/            アイコン生成・エンコーダ回帰テスト(Node、ビルドには不要)
```

ビルド工程なし(素のES Modules)。全パス相対のためGitHub Pagesのサブパス配信でそのまま動く。

## 開発

```sh
# ローカルサーバー(どちらでも)
python3 -m http.server 8080
npx serve

# GIFエンコーダの回帰テスト
node tools/test-gifenc.mjs

# アイコン再生成
node tools/make-icons.mjs
```

Service Workerはhttps時のみ登録するので、localhostではキャッシュを気にせず開発できる。

## デプロイ

mainにpushするだけ(GitHub Pagesがmainブランチのルートを配信)。`sw.js`の`VERSION`を上げるとクライアントのキャッシュが更新される。

## 実装メモ

- **GIFエンコーダは自前実装**(外部依存なし)。LZWのビット幅切替は「次の空きスロットが2^sizeに達した瞬間」にエンコーダ/デコーダ両側で行う規約(KwKwKパターン対策)。`tools/test-gifenc.mjs`が全フレームのラウンドトリップ一致を検証する
- フレーム取得は`<video>`シーク+Canvas。1枚ごとに 取得→減色→LZW圧縮 して生フレームを溜めない(メモリ対策)
- UIへ譲る待機は`MessageChannel`(非表示タブのsetTimeoutスロットリング回避)
- モザイクの「強さ」は画像の長辺に比例したブロックサイズ(細かすぎるモザイクは復元リスクがあるため下限10px)
- 設計ドキュメント: 要件定義・ワイヤーフレームv0.2・フェーズ0検証はClaudeのArtifact参照(個人メモ)
