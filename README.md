# Game Wiki Bot

ゲーム攻略情報を RAG で検索・回答する個人用 Discord Bot の実装スナップショット。

> **注意**: 本リポジトリは個人プロジェクトの断面公開であり、動作保証・サポート・再配布を意図したものではありません。詳細は末尾の [免責](#免責) を参照してください。

## 技術スタック

- **TypeScript / Node.js** — ランタイム
- **discord.js v14** — Discord Bot
- **Ollama (`/api/embed`)** — Embedding (`snowflake-arctic-embed2`, 1024 次元, ローカル GPU 推論)
- **Ollama (`/api/chat`)** — ローカル LLM 推論 (tool-calling 対応モデル)
- **Qdrant** — ベクトル + payload フルテキストのハイブリッド検索
- **cheerio** — HTML パース

## アーキテクチャ概要

- Pre-search hard-gate + Query rewriting (HyDE) + Hybrid retrieval (vector + keyword, RRF) + LLM-based reranker + Negation parser + Structured tool layer (キャラクター / 武器のスキーマ化)
- Agent loop: `callLLMWithTools` に tool 群を渡し、MAX_ITERS=8 で回す。終了後は critic pass で整合性チェック
- 詳細は [docs/architecture.md](docs/architecture.md) / [docs/rag-spec.md](docs/rag-spec.md) を参照

## 前提条件

- Node.js 22+
- Docker / Docker Compose
- NVIDIA GPU + ドライバ (Ollama の GPU 推論用。CPU 実行も一応可能)
- Discord Bot トークン

## セットアップ

### 1. 依存関係インストール

```bash
npm install
```

### 2. 環境変数

```bash
cp .env.example .env
```

| 変数 | 説明 |
|------|------|
| `DISCORD_TOKEN` | Discord Bot トークン |
| `DISCORD_CLIENT_ID` | Discord Application ID |
| `QDRANT_URL` | Qdrant の URL (デフォルト `http://localhost:6333`) |
| `OLLAMA_URL` | Ollama の URL (デフォルト `http://localhost:11434`) |
| `OLLAMA_MODEL` | 使用する LLM モデル |

### 3. インフラ起動

```bash
docker compose up -d qdrant ollama

# LLM / Embedding モデルを Ollama に pull
docker compose exec ollama ollama pull <chat-model>
docker compose exec ollama ollama pull snowflake-arctic-embed2
```

### 4. データ取込

Bot が参照するドキュメントを外部ソースから取得し、Qdrant に格納するパイプラインを手動で走らせる:

```bash
npm run ingest            # 全ゲーム
npm run ingest -- <game>  # ゲーム指定
```

### 5. Bot 起動

```bash
npm run dev   # ホットリロード
npm run bot   # 通常起動
```

## コマンド一覧

### Discord スラッシュコマンド

| コマンド | 説明 |
|---------|------|
| `/ask` | ドキュメントに基づいて質問に回答 |
| `/ingest` | 取込パイプラインを手動実行 (管理者のみ) |

### npm スクリプト

| コマンド | 説明 |
|---------|------|
| `npm run dev` | 開発モード (ホットリロード) |
| `npm run bot` | Bot 起動 |
| `npm run build` | TypeScript ビルド |
| `npm run ingest` | データ取込パイプライン |
| `npm test` | Vitest 実行 |

## ディレクトリ構成

```
src/
├── bot/        # Discord Bot (entrypoint, commands, reply continuation)
├── scraper/    # HTML パースとチャンク化
├── rag/        # Embedder, Qdrant client, agent, reranker, HyDE 等
├── pipeline/   # ingest CLI
├── games/      # ゲームモジュール (GameModule interface + registry)
├── domain/     # ゲーム固有の構造化ドメイン
└── config.ts
```

## 詳細ドキュメント

- [docs/architecture.md](docs/architecture.md) — システム構成
- [docs/rag-spec.md](docs/rag-spec.md) — RAG エンジン仕様
- [docs/scraper-spec.md](docs/scraper-spec.md) — データ取込モジュール仕様
- [docs/discord-bot-spec.md](docs/discord-bot-spec.md) — Discord Bot 仕様

## 免責

- 本リポジトリは**個人実験の成果物スナップショット**です。再利用・デプロイ・商用利用を想定していません (`package.json` の `license` は `UNLICENSED`)
- 外部サイトからデータを取得する取込パイプラインを含みますが、対象サイトの robots.txt / 利用規約の遵守、レートリミット設定、著作権の扱いは**利用者の責任**で行ってください
- 個人利用の範囲で rate-limit を守って運用することを前提としており、そのまま大規模クロールに使用しないでください
- 既知の不整合や未完成箇所が残っている可能性があります
