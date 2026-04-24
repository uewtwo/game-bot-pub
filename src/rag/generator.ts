import { callLLM } from "./llm.js";
import type { SearchResult } from "./vectorStore.js";

export interface StructuredFact {
	heading: string;
	body: string;
	sourceUrl?: string;
	sourceLabel?: string;
}

export interface GenerateOptions {
	game?: string;
	language?: "ja" | "en";
	structured?: StructuredFact[];
	/** Critic 指摘を再生成時の制約として付与する。 */
	critiqueIssues?: string[];
}

export async function generate(
	question: string,
	context: SearchResult[],
	options: GenerateOptions = {},
): Promise<string> {
	const {
		language = "ja",
		structured = [],
		critiqueIssues = [],
	} = options;

	const contextText = context
		.map(
			(r, i) =>
				`[${i + 1}] ${r.metadata.pageTitle}${r.metadata.section ? ` > ${r.metadata.section}` : ""}\n` +
				`Source: ${r.metadata.pageUrl}\n` +
				`${r.text}`,
		)
		.join("\n\n---\n\n");

	const structuredText = structured
		.map((f) => {
			const src = f.sourceUrl
				? `\nSource: ${f.sourceUrl}${f.sourceLabel ? ` (${f.sourceLabel})` : ""}`
				: "";
			return `### ${f.heading}${src}\n${f.body}`;
		})
		.join("\n\n---\n\n");

	const systemPrompt =
		language === "ja"
			? `あなたはゲーム攻略のアシスタントです。以下に与えられる「構造化情報」と「参考情報」を根拠に、質問に日本語で回答してください。

【回答のルール】
1. 必ず日本語で回答すること。参考情報が英語で書かれていても、回答は日本語に翻訳すること。
2. 「構造化情報」（ステータス補正テーブルや武器一覧など）が与えられている場合、それを最優先の根拠として使い、フィルタやランキングなど分析的推論を積極的に行ってよい。
3. 「参考情報」（Wiki の本文）には推奨ビルドや直接的な解説が含まれることがあるので、該当があれば必ず引用してまとめること。
4. 構造化情報からの推論結果と、参考情報の引用は、可能なら両方併記すると望ましい。
5. **質問に出てこない固有名詞 (ボス名・キャラ名・武器名など) を勝手に導入しないこと。参考情報に登場してもそれが質問と関係なければ引用しない。**
6. **「X に対して有効な Y」型の質問では、X の性質を押さえた上で Y がなぜその X に有効なのかを論証すること。**
7. 構造化情報・参考情報のいずれにも根拠がない事実は推測せず、「情報が見つかりませんでした」と明記すること。既知の事項と参考情報が矛盾する場合は参考情報を優先し、矛盾を明記する。
8. 回答には必ず出典 (ソース URL) を含めること。`
			: `You are a game guide assistant. Answer based on the Structured Information and Reference Information below.

Rules:
1. Use Structured Information as the authoritative source for filtering/sorting/reasoning over data.
2. Cite Reference wiki passages when they give direct recommendations.
3. Prefer combining structured reasoning with a wiki citation.
4. **Do NOT introduce proper nouns (boss/character/weapon names) that are not in the question. Even if they appear in the reference, skip them if they are not relevant to the question.**
5. **For "effective Y against X" questions, first establish X's properties, then argue why each recommended Y counters them.**
6. If neither source supports an answer, say "I could not find that information" — do not guess.
7. Always include source URLs.`;

	const headings =
		language === "ja"
			? {
					struct: "## 構造化情報",
					ref: "## 参考情報",
					q: "## 質問",
					constraints: "## 追加の制約 (前回の回答に対する指摘)",
					a: "## 回答（日本語で記述）",
				}
			: {
					struct: "## Structured Information",
					ref: "## Reference Information",
					q: "## Question",
					constraints: "## Additional Constraints (feedback on previous answer)",
					a: "## Answer",
				};

	const sections: string[] = [systemPrompt];
	if (structuredText.length > 0) {
		sections.push(`${headings.struct}\n\n${structuredText}`);
	}
	sections.push(`${headings.ref}\n\n${contextText}`);
	if (critiqueIssues.length > 0) {
		const bullet = critiqueIssues.map((s) => `- ${s}`).join("\n");
		sections.push(`${headings.constraints}\n\n${bullet}`);
	}
	sections.push(`${headings.q}\n\n${question}`);
	sections.push(`${headings.a}\n`);
	const prompt = sections.join("\n\n");

	return callLLM(prompt, {
		temperature: 0.3,
		topP: 0.9,
		maxTokens: 1024,
		numCtx: 8192,
	});
}
