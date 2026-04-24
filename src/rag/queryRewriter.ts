import { callLLM, extractJson, type ChatMessage } from "./llm.js";

export interface RewrittenQuery {
	/** wiki 検索に使う self-contained クエリ (follow-up は直前ターンで解決済み) */
	searchQuery: string;
	/** user の意図が wiki 情報の参照を必要としない軽い質問かどうか (挨拶等) */
	needsWikiSearch: boolean;
}

const SYSTEM_JA = `あなたはゲーム wiki 検索のクエリ書き換えエージェントです。直近のユーザー発話と過去の会話を読み、wiki 全文検索に使う **self-contained な日本語クエリ**に書き直してください。

原則:
- 「それ」「じゃあ」「彼は」「さっきの」等の代名詞・省略は、直前ターンの文脈から解決して固有名詞に置き換える
- キャラ名/ボス名/武器名/武器カテゴリなど、ユーザーが暗黙に持ち出した固有名詞は文字列として明示する
- **固有名詞は元のまま保持**。類似別種と混同しないよう勝手に短縮しない。特に:
  - 「竜のツリーガード」を「ツリーガード」に縮めない (別種)
  - 「英雄のガーゴイル」を「ガーゴイル」に縮めない
  - 長い修飾が付いた名称は、その修飾ごと保持する
- **常夜の王 (バージョン) ペアリング — 重要:** 夜の王の多くは「通常版」と「常夜の王版」の 2 ページに分かれており、数値も耐性も違う。ユーザーの書き方で下流の扱いが決まるので、クエリ本文に必ず以下のマーカーを入れる:
  - バージョン未指定 (「グラディウス」「マリス」「カリゴ」単独) → クエリ末尾に \` [通常版+常夜の王版の両方]\` を付ける。**絶対に片方に絞らない**
  - 「通常グラディウス」「通常XXX」 → クエリ末尾に \` [通常版のみ (常夜の王ではない)]\`
  - 「常夜グラディウス」「グラディウス(常夜)」「グラディウス(常夜の王)」「常夜XXX」 → クエリ末尾に \` [常夜の王版のみ]\`
  - 例: ユーザー「グラディウスの弱点」→ searchQuery: \`夜の獣 グラディウスの弱点 [通常版+常夜の王版の両方]\`
- Elden Ring Nightreign のボス略称/俗称は **正式名と併記** する。例:
  - 「黒ガゴ」→ 「黒き剣の眷属 (黒ガゴ)」
  - 「グラディウス」→ 「夜の獣 グラディウス」
  - 「カリゴ」→ 「夜の霞 カリゴ」
  - 「グノスター」→ 「夜の識 グノスター」
  - 「マリス」→ 「深海の夜 マリス」
  - 「フルゴール」→ 「夜光の騎士 フルゴール」
  - 「リブラ」→ 「夜の魔 リブラ」
  - 「死儀礼」→ 「死儀礼の鳥」
  知らない略称は無理に展開しない
- 元の質問の意図は保ったまま、BM25/embedding の両方で効きやすいキーワード (例: "弱点" "属性" "ステータス補正" "おすすめ" 等) を落とさない
- 挨拶・雑談・お礼のように wiki 情報が要らない発話は needsWikiSearch=false とし、searchQuery は空でよい
- 出力は JSON のみ。説明文・コードフェンス・余計な接頭語を付けない

出力フォーマット:
{"searchQuery": "...", "needsWikiSearch": true|false}`;

const SYSTEM_EN = `You are a query rewriting agent for a game wiki search. Read the latest user utterance and prior conversation, and rewrite it as a **self-contained English query** suitable for full-text wiki search.

Rules:
- Resolve pronouns/ellipsis ("it", "that", "the boss", "also") using prior turns
- Make implicit entity references (character/boss/weapon names) explicit
- Keep high-value keywords like "weakness", "stats", "build", "resistance"
- For pure greetings/chatter that do not need wiki info, set needsWikiSearch=false and searchQuery=""
- Output JSON only, no prose, no code fence

Output format:
{"searchQuery": "...", "needsWikiSearch": true|false}`;

/**
 * 会話履歴 + 新しい質問 → 検索用に書き換えたクエリ。
 * LLM が失敗した場合は fallback として question をそのまま使う。
 */
export async function rewriteQuery(
	question: string,
	history: ChatMessage[],
	language: "ja" | "en" = "ja",
): Promise<RewrittenQuery> {
	const historyText = renderHistory(history, language);
	const system = language === "ja" ? SYSTEM_JA : SYSTEM_EN;
	const prompt = [
		system,
		"",
		language === "ja" ? "## 過去の会話" : "## Prior conversation",
		historyText || (language === "ja" ? "(なし)" : "(none)"),
		"",
		language === "ja" ? "## 直近のユーザー発話" : "## Latest user utterance",
		question,
		"",
		language === "ja" ? "## 出力 (JSON のみ)" : "## Output (JSON only)",
	].join("\n");

	try {
		const raw = await callLLM(prompt, {
			temperature: 0.1,
			maxTokens: 256,
			numCtx: 4096,
		});
		const parsed = extractJson<Partial<RewrittenQuery>>(raw);
		if (parsed && typeof parsed.searchQuery === "string") {
			return {
				searchQuery: parsed.searchQuery.trim() || question,
				needsWikiSearch: parsed.needsWikiSearch !== false,
			};
		}
	} catch (err) {
		console.warn("[queryRewriter] failed, falling back to original question:", err);
	}

	return { searchQuery: question, needsWikiSearch: true };
}

function renderHistory(history: ChatMessage[], language: "ja" | "en"): string {
	if (history.length === 0) return "";
	const userLabel = language === "ja" ? "ユーザー" : "User";
	const botLabel = language === "ja" ? "アシスタント" : "Assistant";
	return history
		.filter((m) => m.role === "user" || m.role === "assistant")
		.map((m) => {
			const label = m.role === "user" ? userLabel : botLabel;
			const content = m.content.slice(0, 500);
			return `- ${label}: ${content}`;
		})
		.join("\n");
}
