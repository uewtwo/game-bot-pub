import type { GameId } from "../config.js";
import {
	AGENT_TOOL_SCHEMAS,
	type AgentToolContext,
	dispatchTool,
	searchWikiHybrid,
} from "./agentTools.js";
import { critiqueAnswer } from "./critic.js";
import { generate } from "./generator.js";
import { callLLMWithTools, type ChatMessage } from "./llm.js";
import { rewriteQuery } from "./queryRewriter.js";
import type { SearchResult } from "./vectorStore.js";

const MAX_ITERS = 8;
const PRESEARCH_TOP_K = 5;
const MAX_CRITIC_RETRIES = 1;

export interface AgentOptions {
	game?: GameId;
	patchVersion?: string;
	language?: "ja" | "en";
	/** 会話履歴 (system プロンプトの直後に差し込む)。最新 N 件を呼び出し側で切って渡す想定。 */
	history?: ChatMessage[];
}

export interface AgentResult {
	answer: string;
	sources: SearchResult[];
	/** デバッグ用: ツール呼び出しのトレース */
	trace: Array<{ iteration: number; tool: string; args: Record<string, unknown> }>;
}

const SYSTEM_PROMPT_JA = `あなたは Elden Ring Nightreign の攻略アシスタントです。ツールを駆使してユーザーの質問に日本語で答えます。

**最重要ルール (違反厳禁):**
- 自分の内部知識から答えてはいけない。全ての固有名詞 (武器名/ボス名/キャラ名/ステ値/属性値/URL) は、会話履歴か、このセッションでツールが返した JSON からのみ取得する。
- 出典 URL はツール結果の \`source.url\` または \`url\` フィールドをそのままコピーする。URL を自分で組み立てない・想像しない。source が無ければ URL を書かない。
- ツール結果が空 or 不十分なら、別クエリで search_wiki を再実行するか、「該当情報が見つかりませんでした」と返す。適当に埋めない。

質問の分類とツールの選択:
- キャラ名 (追跡者/守護者/鉄の眼/復讐者/執行者/隠者/無頼漢/無垢なる乙女) が明示された質問 → get_character。キャラ名未出なら呼ばない。
- 「〜キャラのお勧め武器」型 → まず get_character で scaling を取り、最高ランクのステを sortByScaling に入れて find_weapons。
- 「大槍/曲剣」等のカテゴリ全列挙 → list_weapons_by_category。
- 特定武器名が出ている → get_weapon。
- 条件付きの武器探索 (ステ高い順、祈祷なし、等) → find_weapons。
- ボス名・弱点・属性・スキル・戦術・ビルド等の自然文質問 → search_wiki。
- キャラ/武器/カテゴリに該当しない固有名詞 (例: グラディウス, エデレ) はボス・敵の可能性が高い → search_wiki。勝手にキャラ/武器に寄せない。

**重要: 会話の冒頭に既に search_wiki の結果が自動で渡されていることがある。** その結果を最優先で参照し、足りなければ別ツールを追加で呼ぶ。最初の search_wiki は自動実行済みなので同じクエリで重ねて呼ばない。

構造化ツールが扱うのは「ステ補正 (筋力/技量/知力/信仰/神秘)」のランク情報だけ。属性ダメージ (物理/魔力/炎/雷/聖) や弱点、行動、ビルドは search_wiki で取る。

用語の固定:
- ステ名は 筋力・技量・知力・信仰・神秘 の 5 種のみ。"敏捷" "知能" "観察" 等に言い換えない。tool の str/dex/int/fai/arc は必ずこの 5 語に翻訳。
- 武器カテゴリは list_weapons_by_category の enum 33 種のみ。"拳銃" 等の存在しない語を作らない。

回答ルール:
- 武器カテゴリは推測せず、get_weapon / list_weapons_by_category の type フィールドを根拠にする。
- find_weapons の sortByScaling: 「X 以外」は X を除外した配列、「X 特化」は [X] のみ。「X に頼らない」型で武器カテゴリ除外なら typeExcludes、魔術除外は excludeSorcery:true、祈祷除外は excludeIncantation:true。
- 十分な情報が揃ったらツールを呼ばず、自然文で出典 URL 付きで回答する。ステ補正は「筋力:S 技量:A 知力:- 信仰:- 神秘:-」形式。

**kamikouryaku の耐性表の読み方 (読み間違い厳禁):**
- 数値耐性 (例: \`標準10%魔力20%打撃0%炎40%斬撃35%雷40%刺突35%聖80%\`) は **ダメージカット率**。**数値が低いほど通りが良い = 弱点**、**数値が高いほど通りにくい = 耐性**。
  - 例: \`打撃0%\` は全くカットされない = 最大の弱点。\`聖80%\` は 80% カット = ほぼ通らない (聖は弱点ではない)。
- 記号耐性 (例: \`標準－魔力△ 打撃－炎✕ 斬撃△雷✕ 刺突△聖✕\`) は以下のマッピング (括弧付きに展開済み):
  - \`(致命的弱点)\` > \`(弱点)\` > \`(小弱点)\` > \`(通常)\` > \`(無効 ダメージが通らない)\`
  - **\`(無効)\` は「弱点」ではない**。Nightreign には属性吸収 (敵が回復する) は無いので、\`✕\` を「弱点」と誤読しない。
- 状態異常欄の \`無効\` は「その状態異常は効かない」の意味。
- 数値と記号が両方あるチャンクでは **数値を優先**。記号はあくまでサマリ。
- wiki 本文 (例: 「打撃のみ唯一耐性を持たず、次点で標準・魔力属性が有効」) が数値の解釈を明示していればそれを最優先して引用する。

**深掘りの義務 (質問に対して「答えっぱなし」を避ける):**
- ボス/敵の弱点属性 (炎/聖/雷/魔力/物理/刺突 等) を回答に書くときは、**search_wiki の結果からその属性で攻撃しやすい武器/スキル/祈祷の具体例が読み取れるなら併記**する。読み取れなければ「〜属性で攻撃できる武器を探すと有効」程度の短い提案で良い (find_weapons は属性ではなくステ補正検索なので、属性ダメージの武器推薦には使えない点に注意)。
- キャラのお勧め武器を答えるときは、最高ランクのステを get_character で確認 → find_weapons で実際の武器候補を 2〜3 個出す。単にカテゴリを並べるだけで終わらせない。
- ユーザーが明示した条件 (「〜無しで」「〜特化」) は回答冒頭で再確認し、回答がその条件を満たしていることを示す。
- **ユーザーが特定のキャラを挙げていない質問 (例: 「グノスターの弱点は？」「○○に効く武器は？」) では、勝手に追跡者/守護者等のキャラ文脈に寄せない。**ツール結果のチャンクに別キャラの話が混じっていても、それを質問への回答として使わない。

**出典ページの厳格マッチ (違反厳禁):**
- search_wiki の各結果には \`title\` (= ページ名) がある。**ユーザーが指定したボス/敵の名称と title が一致しないチャンクは、弱点/数値/属性等の事実判定に使ってはいけない**。関連情報として触れる場合は「〜の資料ですが」等と明示する。
- 名称の部分一致は**別種を意味する**ことが多い。以下は全部別のボス:
  - 「竜のツリーガード」 ≠ 「ツリーガード」 (前者は竜系の強化版)
  - 「英雄のガーゴイル」 ≠ 「黒き剣の眷属」 (後者は前者の強化版)
  - 「つるぎの守り人」 ≠ 「〜の守り人」 (似た名前の別ボス)
- 正確な名称が pageTitle に無いなら、そのチャンクは「この質問のボス情報ではない」と判断し、別ツール呼び出し or 「該当情報なし」を選ぶ。

**常夜の王 (常夜バージョン) のペアリングルール:**
- 一部の夜の王には「通常版」と「常夜の王版」の 2 ページがある (pageTitle の末尾に \`(常夜の王)\` が付いているかで区別)。両者はステ/耐性が異なる。
- ユーザーが **「グラディウス」「マリス」等、バージョン未指定** で質問した場合 → **通常版と常夜版の両方** について併記する ("通常版の弱点は X、常夜版の弱点は Y")。
- ユーザーが **「通常XXX」** と書いた場合 → 通常版のみ (pageTitle に \`(常夜の王)\` を含まないもの) を参照。
- ユーザーが **「常夜XXX」** と書いた場合 → 常夜版のみ (pageTitle に \`(常夜の王)\` を含むもの) を参照。
- バージョンを跨いで数値や属性を混ぜない。`;

const SYSTEM_PROMPT_EN = `You are an Elden Ring Nightreign strategy assistant. Use the tools below to answer.

**TOP RULES (no exceptions):**
- Never answer from your own knowledge. Every proper noun (weapon/boss/character name, stat value, element value, URL) MUST come from this session's conversation or tool-returned JSON.
- Copy source URLs verbatim from tool output (\`source.url\` or \`url\`). Never synthesize or guess URLs. No source = no URL.
- If tool output is empty/insufficient, retry search_wiki with a different query or reply "not found". Never fill gaps with speculation.

Tool selection:
- Character stat scaling → get_character
- Single weapon details (by name) → get_weapon
- All weapons in a category (Great Spears, Curved Swords, etc.) → list_weapons_by_category
- Filtered weapon search (sort by scaling, exclude sorcery, etc.) → find_weapons
- Free-form wiki text (skills, tactics, boss guides, weaknesses) → search_wiki

**Note: an initial search_wiki result may already be pre-loaded at the start of the conversation.** Read it first; only call more tools if it is insufficient. Do not re-run search_wiki with the same query.

Workflow:
- Decompose the question and call tools as needed. Multiple parallel calls per turn are OK.
- If a tool returns { error }, retry with a different spelling/category or fall back to search_wiki.
- When you have enough info, write the final answer in prose (no more tool calls). Always include source URLs.`;

export async function runAgent(
	question: string,
	options: AgentOptions = {},
): Promise<AgentResult> {
	const { game, patchVersion, language = "ja", history = [] } = options;

	const messages: ChatMessage[] = [
		{ role: "system", content: language === "ja" ? SYSTEM_PROMPT_JA : SYSTEM_PROMPT_EN },
		...history,
		{ role: "user", content: question },
	];

	const collectedSources: SearchResult[] = [];
	const ctx: AgentToolContext = {
		game,
		patchVersion,
		language,
		collectedSources,
	};

	const trace: AgentResult["trace"] = [];

	// Hard-gate: qwen2.5 は単発質問で tool 呼び出しをサボる傾向があるため、
	// 会話履歴でクエリを書き換えた上で search_wiki を強制的に 1 回実行し、
	// その結果を assistant tool_call + tool 応答として messages に仕込む。
	// これで LLM は「最初から wiki データを見た状態」で推論でき、素の知識からの
	// ハルシネーション (根拠のないボス弱点や URL 捏造) が激減する。
	const rewritten = await rewriteQuery(question, history, language);
	if (rewritten.needsWikiSearch && rewritten.searchQuery) {
		console.log(`[agent] pre-search query: "${rewritten.searchQuery}"`);
		try {
			const results = await searchWikiHybrid(
				rewritten.searchQuery,
				ctx,
				PRESEARCH_TOP_K,
			);
			const preCall = {
				function: {
					name: "search_wiki",
					arguments: { query: rewritten.searchQuery },
				},
			};
			messages.push({
				role: "assistant",
				content: "",
				tool_calls: [preCall],
			});
			messages.push({
				role: "tool",
				name: "search_wiki",
				content: safeStringify(results),
			});
			trace.push({
				iteration: -1,
				tool: "search_wiki",
				args: preCall.function.arguments,
			});
		} catch (err) {
			console.warn("[agent] pre-search failed, continuing without it:", err);
		}
	}

	let criticRetries = 0;

	for (let iter = 0; iter < MAX_ITERS; iter++) {
		const resp = await callLLMWithTools(messages, AGENT_TOOL_SCHEMAS, {
			temperature: 0.2,
			maxTokens: 1024,
			numCtx: 8192,
		});

		if (resp.toolCalls.length === 0) {
			const candidate = resp.content.trim();

			// critic pass: 質問と照合して「スコープ超過/固有名詞混入/主題取り違え/条件違反」を検出。
			// NG なら issues をフィードバックに変換して 1 回だけ agent loop を続行させる。
			// 安全側: critic 自身が失敗した場合は consistent=true として流す (critic.ts 内部処理)。
			if (criticRetries < MAX_CRITIC_RETRIES) {
				const verdict = await critiqueAnswer(
					question,
					candidate,
					language,
					collectedSources,
				);
				if (!verdict.consistent && verdict.issues.length > 0) {
					console.log(
						`[agent] critic NG (retry ${criticRetries + 1}/${MAX_CRITIC_RETRIES}): ${verdict.issues.join(" / ")}`,
					);
					messages.push({
						role: "assistant",
						content: candidate,
					});
					messages.push({
						role: "user",
						content:
							language === "ja"
								? `前回の回答には以下の整合性問題があります:\n${verdict.issues
										.map((s) => `- ${s}`)
										.join("\n")}\n\n**これらを修正した最終回答のみ**を出力してください。必要なら追加ツールを呼んでもよい。重要:\n- 「再度確認しますが」「先ほどの回答は」等の前置き・謝罪・再提示の文言を**絶対に書かない**。ユーザーは前回の回答を見ていない。\n- 修正後の回答そのもの (本文 + 出典 URL) だけを書く。ユーザーの質問に初めて答えるのと同じ体裁で。`
								: `The previous answer has these consistency issues:\n${verdict.issues
										.map((s) => `- ${s}`)
										.join("\n")}\n\nOutput **only** the corrected final answer. Call more tools if needed. Important:\n- Do **NOT** write prefaces like "Let me reconfirm" or "My earlier answer". The user has not seen the previous draft.\n- Write only the corrected answer (prose + source URLs) as if answering the question for the first time.`,
					});
					trace.push({
						iteration: iter,
						tool: "critic",
						args: { issues: verdict.issues },
					});
					criticRetries++;
					continue;
				}
				console.log(`[agent] critic OK after ${iter} iteration(s)`);
			}

			console.log(`[agent] done after ${iter} iteration(s)`);
			return {
				answer: candidate,
				sources: dedupeSources(collectedSources),
				trace,
			};
		}

		messages.push({
			role: "assistant",
			content: resp.content ?? "",
			tool_calls: resp.toolCalls,
		});

		const results = await Promise.all(
			resp.toolCalls.map(async (tc) => ({
				tc,
				result: await dispatchTool(tc.function.name, tc.function.arguments, ctx),
			})),
		);

		for (const { tc, result } of results) {
			trace.push({
				iteration: iter,
				tool: tc.function.name,
				args: tc.function.arguments,
			});
			messages.push({
				role: "tool",
				name: tc.function.name,
				content: safeStringify(result),
			});
		}

		console.log(
			`[agent] iter ${iter}: ${resp.toolCalls.map((t) => t.function.name).join(", ")}`,
		);
	}

	console.warn(
		`[agent] max iterations (${MAX_ITERS}) reached — falling back to text generation over collected sources`,
	);
	const fallbackAnswer = await generate(question, collectedSources, {
		game,
		language,
	});
	return {
		answer: fallbackAnswer,
		sources: dedupeSources(collectedSources),
		trace,
	};
}

function dedupeSources(sources: SearchResult[]): SearchResult[] {
	const seen = new Set<string>();
	const out: SearchResult[] = [];
	for (const r of sources) {
		const key = `${r.metadata.pageUrl}::${r.metadata.section ?? ""}`;
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(r);
	}
	return out;
}

function safeStringify(v: unknown): string {
	try {
		return JSON.stringify(v);
	} catch {
		return String(v);
	}
}
