# データ取込モジュール仕様

## 概要

外部ドキュメントを HTML パースでテキストに変換し、チャンク化してベクトル DB にロードするための取込モジュール。

ソースコード: `src/scraper/`

> 具体的な取得先サイトやエンドポイントは本リポジトリでは明記しません。利用者側で対象を選定し、各サイトの robots.txt / 利用規約・レートリミットを遵守した上で自己責任で運用してください。

## 抽象インターフェース

### WikiScraper

```typescript
interface WikiScraper {
  id: string;       // スクレイパー識別子
  game: GameId;     // ゲーム ID
  scrape(): Promise<ScrapedPage[]>;
}
```

### ScrapedPage / ScrapedSection

```typescript
interface ScrapedPage {
  url: string;
  title: string;              // ページタイトル (h1 等から抽出)
  content: string;            // ページ全体のテキスト
  sections: ScrapedSection[]; // セクション分割済みテキスト
  tables?: ScrapedTable[];    // テーブル抽出 (任意)
  game: GameId;
  source: string;             // スクレイパー ID
  scrapedAt: string;          // ISO8601
}

interface ScrapedSection {
  heading: string;
  content: string;
  level: number;              // h2-h4
}
```

## クロール方式

- 起点ページから BFS / DFS でリンクをたどる
- 既訪問 URL は Set で排除
- ページ数・深さに上限を設ける
- `sitemap.xml` が公開されているサイトは BFS の代わりに sitemap を使って一括取得する (`src/scraper/sitemap.ts`)

## リンク抽出の方針

サイトごとに内部リンクの判定と除外パターンを実装する。共通原則:

- 画像・バイナリ (`.png` / `.jpg` / `.gif` / `.webp` 等) は除外
- Wiki 系 (PukiWiki 等) の内部コマンド (`cmd=` / `plugin=` / `act=` 相当) は弾き、ページ名は保持
- ページ単位の URL 正規化 (fragment 除去、末尾スラッシュの統一等)

## HTML パース

各スクレイパーはサイト固有の構造に合わせてコンテンツ領域を特定し、`nav / header / footer / script / style / .sidebar / 広告系` を除去してからテキスト抽出する。

### セクション抽出

共通ユーティリティ `src/scraper/sectionExtractor.ts` で、h2-h4 見出しをキーに次の見出しまでの本文を切り出す。見出し前の本文も取りこぼさないように実装している。

### 画像 title 属性の保持 (`textWithIcons.ts`)

要素によっては属性・記号・アイコンで情報が表現されているので、素朴に `$.text()` せず `<img title="...">` の `title` / `alt` を本文中のテキストとして復元する。

### テーブル抽出 (`tableExtractor.ts`)

`<table>` は独立した意味単位として別途抽出し、見出し行を残した行形式に整形する。

## HTTP キャッシュ

`src/scraper/httpCache.ts` でディスクキャッシュ + 条件付き GET を実装している。

- `data/scrape-cache/` に本文を保存
- 次回以降は `ETag` / `If-Modified-Since` を送って 304 ならスキップ
- `GAMEBOT_NO_CACHE=1` で強制再取得

## Rate Limiting

取得先サイトに応じて 500ms〜800ms のスリープを挟む。並列度は `parallelCrawl.ts` の concurrency pool (既定 4、控えめな場所は 2) で制限する。

## テキスト分割 (`chunker.ts`)

| パラメータ | 値 |
|-----------|-----|
| チャンクサイズ | 500 (words) |
| オーバーラップ | 80 (words) |
| 分割基準 | `Intl.Segmenter("ja")` による文単位 |

### 分割戦略

1. 各 `ScrapedSection` を個別にチャンク化 (ページタイトル + セクション見出しをプレフィックスに付与)
2. セクション外のテキストも逃さないようページ全体を別途チャンク化
3. テキスト先頭の文字列で重複チャンクを排除

### チャンク ID

`src/utils/id.ts` の `toChunkId()` が `url + section + index` から SHA-1 → UUIDv5 相当の文字列を生成する。同じ入力は同じ ID になるので、再取込時は自動 upsert される。

### メタデータ

```typescript
interface ChunkMetadata {
  game: string;
  source: string;
  pageTitle: string;
  pageUrl: string;
  section?: string;
  patchVersion?: string;
  scrapedAt: string;
}
```

### バージョン検出

本文から `/(?:ver\.?|version|patch|v)\s*(\d+\.\d+(?:\.\d+)?)/gi` でマッチし、複数あれば最後の値を採用する。

## エントリポイント

```typescript
scrapeAll(): Promise<ScrapedPage[]>            // 全登録スクレイパー
scrapeByGame(game: GameId): Promise<ScrapedPage[]>  // ゲーム単位
```

## 新しいソースの追加

1. `src/scraper/sources/<game>/<source>.ts` を作成し `WikiScraper` を実装
2. ゲームモジュール (`src/games/<game>/index.ts`) の scraper リストに登録
3. `GameModule` レジストリ (`src/games/registry.ts`) から自動的に取込対象に入る
