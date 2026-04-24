# システムアーキテクチャ

## 概要

RAG (Retrieval Augmented Generation) パターンで外部ドキュメントの情報をベクトル + キーワードのハイブリッド検索し、ローカル LLM で回答を生成するシステム。

## 方式選定の背景

ファインチューニングではなく RAG を採用した理由:

| 要件 | RAG | ファインチューニング |
|------|-----|-------------------|
| 頻繁な更新への追従 | 再取込 + 再 Embed のみ (数分) | 再学習が必要 (数時間 + GPU) |
| バージョン別の出し分け | メタデータフィルタで対応可 | バージョンごとにモデルが必要 |
| 出典の提示 | 検索結果から URL を返せる | モデル出力に依存 (不安定) |
| TypeScript 完結 | 可能 | 学習パイプラインは Python 必須 |

## データフロー

### データ取込パイプライン (バッチ処理)

```
External HTML
  │
  ▼
Scraper (cheerio)          HTML → テキスト抽出
  │                        Rate limiting あり
  ▼
Chunker                    文単位分割 (Intl.Segmenter, 500w / 80 overlap)
  │                        メタデータ付与: game, source, pageTitle, patchVersion, scrapedAt
  ▼
Embedder (Ollama HTTP)     snowflake-arctic-embed2 で 1024 次元ベクトル生成
  │                        バッチ処理 (batchSize=128, 二分法 skip で bad chunk を特定)
  ▼
Qdrant                     ベクトル + payload を upsert
                           game / source / patchVersion に keyword index
                           text に multilingual full-text index
```

### クエリフロー (リアルタイム)

```
User Question (+ optional game / version)
  │
  ▼
Query Rewriter (LLM)       会話履歴から自己完結クエリに書き換え (temp 0.1)
  │
  ▼
Pre-search Hard-gate       search_wiki を 1 回強制実行し、agent に食わせる
  │                        (HyDE → embed + keyword → RRF → LLM rerank)
  ▼
Agent Loop (LLM)           tool_calls で複数ツールを呼び分け (MAX_ITERS=8, temp 0.2)
  │                        - get_character / get_weapon / list_weapons_by_category
  │                        - find_weapons (構造化フィルタ)
  │                        - search_wiki (ハイブリッド検索の再呼び出し)
  ▼
Critic pass (LLM)          スコープ/固有名詞/主題整合を検査。NG なら 1 回再生成
  │
  ▼
Discord Embed              回答 + 出典 URL を返却
```

## コンポーネント構成

```
Discord Bot (discord.js v14)
├── /ask command        クエリ受付 → agent → 回答返却
├── /ingest command     管理者: 手動データ再取込
├── reply continuation  返信経由のフォローアップ回答
└── (cron は無効化中)   取込は手動実行

RAG Engine (src/rag/)
├── retriever.ts        ask() エントリポイント
├── agent.ts            Pre-search hard-gate + agent loop + critic
├── queryRewriter.ts    代名詞解決 / 自己完結化
├── hyde.ts             仮想回答生成 (temp 0.5, embedding 側を広げる)
├── agentTools.ts       ツール dispatch + RRF + negation soft penalty
├── tools.ts            構造化ツール実装 (get_character / find_weapons 等)
├── reranker.ts         LLM-as-reranker (0-5 点採点, batch=6)
├── negationParser.ts   否定条件の抽出
├── critic.ts           最終回答の整合性チェッカ
├── embedder.ts         Ollama /api/embed 経由、二分法 skip
├── vectorStore.ts      Qdrant client, hybrid index, upsert/search
├── generator.ts        Ollama /api/chat (フォールバック用)
├── llm.ts              tool-calling ラッパ
├── conversationStore.ts 会話履歴の永続化 (SHA1 key)
├── chunkNormalizer.ts  記号表 → インライン展開等の正規化
└── aliases.ts          略称 → 正式名の辞書

Data Pipeline (src/pipeline/)
└── ingest.ts           scrape → chunk → embed → upsert の一連処理
```

```
┌──────────────┐        ┌──────────────┐
│  Qdrant      │        │  Ollama      │
│  (Docker)    │        │  (Docker)    │
│  :6333       │        │  :11434      │
│  Cosine      │        │  LLM + Embed │
└──────────────┘        └──────────────┘
```

## 技術スタック詳細

| レイヤー | 技術 | 選定理由 |
|---------|------|---------|
| ランタイム | Node.js 22+ | ESM, fetch 標準搭載 |
| 言語 | TypeScript | 型安全性 |
| Discord | discord.js v14 | slash command + embed 返却 |
| HTML パース | cheerio | 軽量・高速、Python 不要 |
| Embedding | Ollama `/api/embed` + `snowflake-arctic-embed2` | 1024 次元 / 多言語 / GPU 自動検出 |
| ベクトル DB | Qdrant | payload index で keyword/full-text + vector を同居 |
| LLM | Ollama (`/api/chat`) | tool_calls 対応モデル、ローカル完結 |
| 設定 | zod + dotenv | 型安全な env バリデーション |
| テスト | Vitest | ESM native |

## Embedding モデル

| 項目 | 値 |
|------|-----|
| モデル | `snowflake-arctic-embed2` (Ollama) |
| 次元数 | 1024 |
| 推論 | Ollama 経由 (GPU 自動検出) |
| バッチ | `embedBatch` で batchSize=128、失敗時は二分法で bad chunk を特定して skip |

### 以前の構成からの変更経緯

当初は `@huggingface/transformers` (onnxruntime-node, CPU) + `all-MiniLM-L6-v2` (384 次元) を使っていたが、以下の理由で Ollama + `snowflake-arctic-embed2` に切り替えた。

- onnxruntime-node は CPU のみで GPU が遊んでいた
- 384d + 英語寄りモデルでは日英混在クエリの retrieval 精度が伸び悩んだ
- Ollama なら GPU 自動検出で追加インフラ不要、HTTP 一本で差し替え可能

## LLM

Ollama 上で動作する tool-calling 対応モデルを使用。`.env` の `OLLAMA_MODEL` で差し替え可能。

## ベクトル DB スキーマ

### Collection

| フィールド | 型 | 説明 |
|-----------|-----|------|
| vector | float[1024] | Embedding ベクトル |
| text | string | チャンクテキスト (multilingual full-text index) |
| game | keyword (indexed) | ゲーム ID |
| source | keyword (indexed) | スクレイパー ID |
| pageTitle | string | ページタイトル |
| pageUrl | string | ソース URL |
| section | string | セクション見出し (optional) |
| patchVersion | keyword (indexed) | パッチバージョン (optional) |
| scrapedAt | string | 取得日時 (ISO8601) |

距離関数: Cosine

Qdrant の `text` フィールドに multilingual の full-text index を張ることで、同一コレクションで vector 検索と BM25 疑似キーワード検索の両方を実行できる。両検索を並列発行して Reciprocal Rank Fusion (RRF_K=60) で統合するのが retrieval の基本形。

## インフラ構成

### ローカル開発 (docker-compose)

```
docker compose
├── qdrant     :6333, :6334
├── ollama     :11434 (GPU passthrough)
└── bot        (depends_on: qdrant, ollama)
```

本番相当の運用は想定していない (個人用スナップショット)。
