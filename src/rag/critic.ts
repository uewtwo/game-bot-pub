import { callLLM, extractJson } from "./llm.js";
import type { SearchResult } from "./vectorStore.js";

export interface CritiqueResult {
	/** 回答がユーザーの質問に対して整合しているか */
	consistent: boolean;
	/** NG の具体理由 (LLM が書いた日本語 1-3 項目)。消費側の再プロンプトに注入する。 */
	issues: string[];
}

const SOURCE_EXCERPT_CHARS = 600;
const MAX_SOURCES_IN_PROMPT = 3;

const SYSTEM_JA = `あなたは RAG の回答を監査する批判エージェントです。ユーザーの質問、アシスタントの回答、及び回答の根拠となった出典抜粋を受け取り、回答がユーザーの質問に正しく答えているかを判定します。

以下のパターンは **必ず** NG (consistent=false) として検出してください:

A) **スコープの超過/ずれ**: ユーザーが限定していない主体・属性を回答が勝手に想定している。例:
   - Q「グノスターに効く武器は？」(キャラ未指定) に対し A「追跡者ならXX武器」(追跡者を勝手に想定)
   - Q「曲剣でお勧めは？」に対し A「直剣ならXX武器」(曲剣の条件を無視)

B) **固有名詞の混入**: 回答が、質問と出典のいずれにも出てこない固有名詞 (武器名/キャラ名/ボス名) を使っている。

C) **主題の取り違え**: 質問のボス/キャラと別のボス/キャラについての情報で答えている。
   - Q「黒ガゴの弱点は？」(= 黒き剣の眷属) に A がカリゴについて答えている、等

D) **条件を満たしていない**: ユーザーが「X 以外」「X 無し」等の除外条件を出しているのに、回答が X を含む。

E) **出典との矛盾**: 回答が、出典抜粋の明示的な記述と正反対/矛盾している。特に:
   - 出典が「X属性はほぼ通らない/高耐性」と書いているのに、回答が「X属性が弱点」と言っている
   - 出典の数値耐性表 (例: \`炎:40%カット(小弱点)\`, \`聖:80%カット(ほぼ無効)\`) の括弧ラベルと逆の主張をしている
   - 出典に明示された数値・事実と異なる値を回答が出している

F) **別ページ情報の混入 (名称違いのエンティティを混ぜる)**: 質問のエンティティと異なる pageTitle のチャンクから弱点/数値を拾って回答に使っている。特に:
   - 質問「竜のツリーガードの弱点」に対し、pageTitle「ツリーガード」(竜無し) のチャンクから弱点を引用している
   - 質問「グラディウスの弱点」で、通常版と常夜の王版 ( pageTitle に \`(常夜の王)\` が含まれる) のデータを混ぜている / 片方しか触れていない (ユーザーがバージョン未指定の場合は両方答える必要がある)
   - 質問「通常グラディウス」に対し、常夜の王版のデータを混ぜている / 逆もまた同様

判定は厳しめに。以下は OK (consistent=true) として通してください:
- 回答が「情報が見つかりませんでした」系で、固有名詞を勝手に出していない
- 関連情報として複数キャラ/複数武器を補足的に併記しているが、質問の主題はちゃんと答えている

出力は必ず以下の JSON のみ:
{"consistent": true|false, "issues": ["理由1", "理由2"]}
consistent=true の時は issues=[] で良い。コードフェンス不要。`;

const SYSTEM_EN = `You are an audit agent for a RAG answer. Given a user question, the assistant's answer, and the source excerpts that backed the answer, judge whether the answer addresses the user's question correctly.

Flag as consistent=false whenever:
A) Scope mismatch — the answer assumes a subject/attribute the user did not specify (e.g. Q about "Gnoster" answered with Tracker character context).
B) Entity injection — the answer uses a proper noun that appears in neither the question nor the sources.
C) Wrong subject — the answer is about a different boss/character than asked.
D) Ignores a constraint — the user said "without X" or "except X" but the answer includes X.
E) Contradicts sources — the answer directly contradicts an explicit statement in the source excerpts (e.g. source says "holy barely damages it" but answer claims "holy is the weakness"; or source shows "fire:40% cut (minor weakness)" but answer says fire is immune).

Be strict. Pass-through cases:
- Answer is a polite "not found" with no fabricated entities.
- Answer mentions multiple entities as supplementary info but the main subject is correct.

Output MUST be JSON only:
{"consistent": true|false, "issues": ["reason1", "reason2"]}
If consistent=true, issues=[]. No code fences.`;

/**
 * 質問と回答を監査して整合性を判定する。
 * sources を渡すと「出典と回答の矛盾」も検出できる (数値耐性の逆解釈等)。
 * LLM call なので数秒コスト。NG 時は呼び出し側で 1 回だけ再回答を試みる想定。
 */
export async function critiqueAnswer(
	question: string,
	answer: string,
	language: "ja" | "en" = "ja",
	sources: SearchResult[] = [],
): Promise<CritiqueResult> {
	const system = language === "ja" ? SYSTEM_JA : SYSTEM_EN;
	const sourcesBlock = renderSources(sources, language);
	const prompt = [
		system,
		"",
		language === "ja" ? "## ユーザーの質問" : "## User question",
		question,
		"",
		language === "ja" ? "## アシスタントの回答" : "## Assistant answer",
		answer,
		"",
		sourcesBlock,
		"",
		language === "ja" ? "## 判定 (JSON のみ)" : "## Verdict (JSON only)",
	].join("\n");

	try {
		const raw = await callLLM(prompt, {
			temperature: 0.1,
			maxTokens: 256,
			numCtx: 4096,
		});
		const parsed = extractJson<Partial<CritiqueResult>>(raw);
		if (parsed && typeof parsed.consistent === "boolean") {
			return {
				consistent: parsed.consistent,
				issues: Array.isArray(parsed.issues)
					? parsed.issues.filter((x): x is string => typeof x === "string")
					: [],
			};
		}
		console.warn("[critic] could not parse verdict, defaulting to consistent=true");
	} catch (err) {
		console.warn("[critic] LLM call failed, defaulting to consistent=true:", err);
	}
	// パース失敗時は安全側に倒して consistent=true (流す) にする
	return { consistent: true, issues: [] };
}

function renderSources(
	sources: SearchResult[],
	language: "ja" | "en",
): string {
	if (sources.length === 0) {
		return language === "ja" ? "## 出典抜粋\n(なし)" : "## Sources\n(none)";
	}
	const header = language === "ja" ? "## 出典抜粋" : "## Sources";
	const blocks: string[] = [];
	for (const r of sources.slice(0, MAX_SOURCES_IN_PROMPT)) {
		const title = r.metadata.pageTitle || "(untitled)";
		const section = r.metadata.section ? ` > ${r.metadata.section}` : "";
		const excerpt = r.text.slice(0, SOURCE_EXCERPT_CHARS).replace(/\s+/g, " ");
		blocks.push(`- ${title}${section}\n  ${excerpt}`);
	}
	return `${header}\n${blocks.join("\n")}`;
}
