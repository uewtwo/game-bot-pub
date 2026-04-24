# Discord Bot 仕様

## 概要

discord.js v14 ベースの Discord Bot。スラッシュコマンドでユーザーからの質問を受付け、RAG エンジンで回答を生成して返却する。

ソースコード: `src/bot/`

## 起動シーケンス

```
1. initEmbedder()         Embedding モデルをメモリにロード
2. ensureCollection()     Qdrant Collection の存在確認
3. registerCommands()     Discord にスラッシュコマンドを登録
4. client.login()         Discord Gateway に接続
5. cron.schedule()        週次更新ジョブをスケジュール
```

## Intent

| Intent | 用途 |
|--------|------|
| `Guilds` | ギルド情報の取得 (コマンド登録に必要) |

Message Content Intent は不要 (スラッシュコマンドのみ使用)。

## スラッシュコマンド

### /ask

Wiki 情報に基づいてゲームの質問に回答する。

| パラメータ | 型 | 必須 | 説明 |
|-----------|-----|------|------|
| `question` | String | Yes | 質問内容 |
| `game` | String (Choice) | No | 対象ゲーム |
| `version` | String | No | パッチバージョン (フリーテキスト) |

**game の選択肢:**
- `Elden Ring Nightreign` → `nightreign`
- `Slay the Spire 2` → `sts2`

**処理フロー:**

```
1. interaction.deferReply()           応答待ち表示
2. ask(question, { game, version })   RAG エンジンで回答生成
3. EmbedBuilder で回答を整形
4. interaction.editReply({ embeds })  回答を送信
```

**回答フォーマット (Discord Embed):**

| フィールド | 内容 |
|-----------|------|
| Color | `0x5865F2` (Discord Blurple) |
| Title | "回答" |
| Description | LLM 生成テキスト (最大 4096 文字) |
| Fields[0] | "参考ソース": マークダウンリンクのリスト (最大 5 件, 1024 文字) |
| Footer | `Version: {version}` (バージョン指定時のみ) |

**エラー時:** 「エラーが発生しました。しばらく後に再度お試しください。」

### /ingest

Wiki データの手動再取込。管理者のみ実行可能。

| パラメータ | 型 | 必須 | 説明 |
|-----------|-----|------|------|
| `game` | String (Choice) | No | 対象ゲーム (省略で全ゲーム) |

**権限:** `PermissionFlagsBits.Administrator`

**処理フロー:**

```
1. interaction.deferReply({ ephemeral: true })
2. editReply("データ取込を開始しました...")
3. ingest(game)
4. followUp("データ取込が完了しました!")
```

応答は ephemeral (実行者のみに表示)。

## 週次自動更新

| 設定 | 値 |
|------|-----|
| スケジュール | `0 3 * * 0` (毎週日曜 3:00 AM) |
| ライブラリ | node-cron |
| 処理 | `ingest()` (全ゲーム再取込) |

Bot プロセスが起動している間のみ有効。Docker で `restart: unless-stopped` を設定して永続化。

## コマンド登録

起動時に `REST.put(Routes.applicationCommands())` でグローバルコマンドとして登録。
ギルド単位ではなくアプリケーション単位で登録するため、Bot が参加している全サーバーで利用可能。

グローバルコマンドの反映には最大 1 時間かかる場合がある。開発中はギルド単位の登録 (`Routes.applicationGuildCommands()`) に切り替えると即時反映される。

## エラーハンドリング

| エラー箇所 | 処理 |
|-----------|------|
| コマンド実行中の例外 | コンソールにログ出力 + ユーザーにエラーメッセージ返却 |
| 既に応答済みの場合 | `followUp()` で追加メッセージを送信 |
| RAG エンジンのエラー | catch して汎用エラーメッセージを返却 |
| Bot 起動失敗 | `process.exit(1)` |

## 設定 (環境変数)

| 変数 | 説明 | デフォルト |
|------|------|-----------|
| `DISCORD_TOKEN` | Bot トークン | (必須) |
| `DISCORD_CLIENT_ID` | Application ID | (必須) |
| `QDRANT_URL` | Qdrant 接続先 | `http://localhost:6333` |
| `OLLAMA_URL` | Ollama 接続先 | `http://localhost:11434` |
| `OLLAMA_MODEL` | 使用する LLM モデル | `llama3:8b` |

zod でバリデーション。必須項目が欠けている場合は起動時にエラー終了。

## 新しいコマンドの追加方法

1. `src/bot/commands/` に新しいファイルを作成
2. `data` (SlashCommandBuilder) と `execute` 関数を export
3. `src/bot/index.ts` で import し、`commands` Collection に追加

```typescript
// src/bot/commands/example.ts
import { SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

export const data = new SlashCommandBuilder()
  .setName("example")
  .setDescription("説明");

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.reply("Hello!");
}
```

## Discord Developer Portal の設定

### 必要な Bot Permissions

- Send Messages
- Embed Links
- Use Slash Commands

### OAuth2 Scopes

- `bot`
- `applications.commands`

### Privileged Gateway Intents

不要 (Message Content Intent は使用しない)。
