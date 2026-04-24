# RAG エンジン仕様

## 概要

Retrieval Augmented Generation (RAG) パターンで質問応答を行うエンジン。ユーザーの質問を書き換え / 埋め込み化し、Qdrant からのハイブリッド検索結果を Ollama LLM のツール呼び出しエージェントに渡して回答を生成する。

ソースコード: `src/rag/`

## モジュール構成

```
src/rag/
├── retriever.ts         ask() 公開エントリ。session 履歴のロード/リセット/保存
├── agent.ts             Pre-search hard-gate + agent loop + critic 統合
├── queryRewriter.ts     会話履歴から self-contained な検索クエリに書き換え
├── hyde.ts              Hypothetical Document Embeddings (仮想回答生成)
├── agentTools.ts        ツール dispatch, RRF, negation soft penalty, 前処理
├── tools.ts             構造化ツール (get_character, find_weapons 等) の実装
├── reranker.ts          LLM-as-reranker (0-5 点採点 + バッチ投入)
├── negationParser.ts    否定条件 (「〜なし」「without …」等) の抽出
├── critic.ts            最終回答のスコープ/固有名詞整合チェック
├── embedder.ts          Ollama /api/embed クライアント (二分法 skip)
├── vectorStore.ts       Qdrant クライアントと hybrid search
├── generator.ts         フォールバック用の素の LLM 生成
├── llm.ts               tool-calling 対応 Ollama /api/chat ラッパ
├── conversationStore.ts 会話履歴の永続化
├── chunkNormalizer.ts   記号テーブルのインライン展開等
└── aliases.ts           略称辞書
```

## Embedder (`embedder.ts`)

### モデル

| 項目 | 値 |
|------|-----|
| モデル | `snowflake-arctic-embed2` (Ollama) |
| フレームワーク | Ollama `/api/embed` HTTP |
| 出力次元 | 1024 |
| 推論 | GPU 自動検出 (Ollama に委任) |

### API

```typescript
initEmbedder(): Promise<void>            // warmup + 次元チェック
embed(text: string): Promise<number[]>   // 単一テキスト
embedBatch(texts: string[], role?, batchSize=128): Promise<Array<number[] | null>>

export const EMBEDDING_DIM = 1024;
```

### 失敗時の挙動 (二分法 skip)

まれに Ollama が特定の Unicode 列で 500 / NaN を返し、バッチが丸ごと落ちることがある。`embedWithSkip` はバッチが失敗したら要素数 1 になるまで半分ずつに割り、失敗した単一要素だけを `null` として返す。呼び出し側で `null` を除外しつつ、健全な chunk はそのまま embed できる。

## Vector Store (`vectorStore.ts`)

### Qdrant コレクション

| 設定 | 値 |
|------|-----|
| ベクトルサイズ | 1024 |
| 距離関数 | Cosine |
| Payload Index | `game` / `source` / `patchVersion` (keyword), `text` (multilingual full-text) |

### API

```typescript
ensureCollection(): Promise<void>
upsertChunks(chunks: Chunk[], embeddings: (number[] | null)[]): Promise<void>
search(queryEmbedding: number[], options?: { game?; patchVersion?; limit? }): Promise<SearchResult[]>
keywordSearch(query: string, options?: { game?; patchVersion?; limit? }): Promise<SearchResult[]>
deleteByGame(game: string): Promise<void>
```

### Hybrid Retrieval

`agentTools.ts` の `searchWikiHybrid` が中心となり、以下を並列発行してから Reciprocal Rank Fusion で統合する。

- Vector search (cosine, `search`)
- Keyword search (Qdrant の `text` full-text index, `keywordSearch`)

```
RRF_K = 60
score(chunk) = Σ_pipe 1 / (RRF_K + rank_pipe + 1)
```

Positive query 側は HyDE の仮想回答と結合して埋め込みを膨らませ、negative (除外) 側は `negationParser` の結果を使って rerank 後に soft penalty (`-0.25 × 出現語数`) を掛ける。

### Point ID

チャンク ID は `src/utils/id.ts` の SHA-1 ベース UUIDv5 相当。URL + section + index が同じなら必ず同一 UUID を生成するので、再取込時に自動 upsert される。

## Retriever (`retriever.ts`)

RAG の公開エントリポイント。

```typescript
ask(question: string, options?: AskOptions): Promise<AskResult>

interface AskOptions {
  game?: GameId;
  patchVersion?: string;
  language?: "ja" | "en";
  sessionKey?: string;      // 会話履歴の key
  useHistory?: boolean;     // 履歴を agent に注入するか
  resetHistory?: boolean;   // ロード前に履歴を初期化するか (/ask 用)
}

interface AskResult {
  answer: string;
  sources: Array<{ title; url; section?; score }>;
}
```

### 履歴の扱い

- `/ask` は `resetHistory: true` で毎回まっさらから始める (別トピックのリークを防ぐ)
- Discord の「返信」経由の follow-up は `useHistory: true` で直前の turn を継いで回答する

## Agent (`agent.ts`)

### Pre-search Hard-gate

LLM が tool を呼ばずに学習時知識で即答してしまうのを防ぐため、エージェント起動直後に `search_wiki` を強制的に 1 回走らせ、その結果を `assistant tool_call + tool response` の形で会話履歴に差し込む。LLM は「最初から Wiki データを見た状態」で推論を始める。

### Agent Loop

- `MAX_ITERS = 8`
- tool 群: `get_character`, `get_weapon`, `list_weapons_by_category`, `find_weapons`, `search_wiki`
- `resp.toolCalls.length === 0` で終了 → critic pass へ
- iteration 打ち切り時は収集済み source で `generate()` フォールバック

### Critic Pass

`critic.ts` が「スコープ超過 / 固有名詞混入 / 主題取り違え / 条件違反」を検査し、`consistent === false` かつ `issues` がある場合は 1 回だけ agent loop を再実行 (`MAX_CRITIC_RETRIES = 1`)。critic 自身が失敗した場合は `consistent = true` 扱いで続行する (安全側)。

## Reranker (`reranker.ts`)

cross-encoder ではなく、Ollama 上の LLM に 0〜5 点で直接採点させる方式。既に LLM が稼働しているのでモデル追加運用が不要、かつドメイン知識が暗黙的に反映される。

- chunk preview は 600 字に制限
- バッチサイズ 6
- temperature 0.1 (採点の一貫性重視)

## HyDE (`hyde.ts`)

仮想回答生成は多様性が欲しい (embedding の検索空間を広げたい) ため、temperature = 0.5 で生成。オリジナル質問と結合 (`positiveQuery + "\n" + hypothetical`) して embedding 検索に投げる。

## Generator (`generator.ts`)

### Ollama API

| 設定 | 値 |
|------|-----|
| エンドポイント | `{OLLAMA_URL}/api/generate` |
| ストリーミング | 無効 |
| temperature | 0.3 |
| top_p | 0.9 |
| max tokens | 1024 |

agent が MAX_ITERS に達した際のフォールバックとして、収集済み SearchResult を参照情報としてプロンプトに組み、素の生成を行う。通常経路ではあまり呼ばれない。

### システムプロンプト (フォールバック時)

**日本語 (デフォルト):**

> あなたはゲーム攻略のアシスタントです。以下の参考情報に基づいて質問に回答してください。
> 参考情報にない内容は推測せず「情報が見つかりませんでした」と回答してください。
> 回答には出典（ソースURL）を含めてください。

## 温度設計

役割ごとに温度を段階化してパイプライン全体を安定化させている。

| モジュール | temperature | 意図 |
| --- | --- | --- |
| `queryRewriter` | 0.1 | 検索クエリの一意性 |
| `reranker` | 0.1 | 採点の一貫性 |
| `agent` | 0.2 | tool 選択の揺らぎ抑制 |
| `generator` | 0.3 | 最終回答の読みやすさ |
| `hyde` | 0.5 | 仮想回答の多様性 |

## バージョンフィルタリング

- 指定あり: `patchVersion` の完全一致フィルタ
- 指定なし: フィルタなし (新しい `scrapedAt` が自然にスコア上位に来る)
- `patchVersion` 無記載の chunk は指定時のフィルタに引っかからない → `scrapedAt` で近似

## データ更新時の動作

`ingest` パイプラインは対象ゲームの既存データを `deleteByGame()` で全削除してから全量 upsert する (差分ではなく全量入替)。

- 削除されたページの古いデータが残らない
- チャンク ID の衝突リスクを回避
- 実行頻度が低いので全量でも実害なし
