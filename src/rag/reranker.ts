import { callLLM, extractJson } from "./llm.js";
import type { SearchResult } from "./vectorStore.js";

const RERANK_BATCH_SIZE = 6;
const CHUNK_PREVIEW_CHARS = 600;

interface RerankScore {
	id: number;
	score: number;
}

const RERANK_PROMPT_JA = `あなたは検索結果の関連度評価器です。与えられた質問に対して、各チャンクがどれだけ「質問に直接答える根拠になるか」を 0〜5 で採点してください。

採点基準:
5: 質問に直接答える固有名詞や数値を含む
4: 強く関連する。答えの一部になる
3: 話題は合うが具体性が薄い
2: 同じカテゴリだが質問とはズレている
1: 関連語があるだけ
0: 無関係

回答は厳密な JSON のみ。コードフェンス禁止。
形式: {"scores":[{"id":0,"score":4},{"id":1,"score":2},...]}

質問: {{Q}}

チャンク:
{{CHUNKS}}

出力:`;

const RERANK_PROMPT_EN = `You are a relevance scorer. Rate each chunk on 0-5 for how directly it answers the question.
5: contains the exact answer (names/numbers)
4: strongly relevant, partial answer
3: on-topic but vague
2: same category, off-target
1: only tangentially related
0: unrelated

Return STRICT JSON only, no code fences.
Format: {"scores":[{"id":0,"score":4},{"id":1,"score":2},...]}

Question: {{Q}}

Chunks:
{{CHUNKS}}

Output:`;

export async function rerank(
	question: string,
	candidates: SearchResult[],
	topK: number,
	language: "ja" | "en" = "ja",
): Promise<SearchResult[]> {
	if (candidates.length <= topK) return candidates;

	const scores = new Map<number, number>();

	for (let i = 0; i < candidates.length; i += RERANK_BATCH_SIZE) {
		const batch = candidates.slice(i, i + RERANK_BATCH_SIZE);
		const batchScores = await scoreBatch(question, batch, language);
		for (const { id, score } of batchScores) {
			scores.set(i + id, score);
		}
	}

	const ranked = candidates
		.map((c, idx) => ({
			candidate: c,
			rerankScore: scores.get(idx) ?? 0,
			originalRank: idx,
		}))
		.sort((a, b) => {
			if (b.rerankScore !== a.rerankScore) return b.rerankScore - a.rerankScore;
			return a.originalRank - b.originalRank;
		})
		.slice(0, topK)
		.map((r) => r.candidate);

	return ranked;
}

async function scoreBatch(
	question: string,
	batch: SearchResult[],
	language: "ja" | "en",
): Promise<RerankScore[]> {
	const chunksText = batch
		.map((r, idx) => {
			const title = r.metadata.pageTitle;
			const section = r.metadata.section ? ` > ${r.metadata.section}` : "";
			const body = r.text.slice(0, CHUNK_PREVIEW_CHARS).replace(/\s+/g, " ");
			return `[${idx}] ${title}${section}\n${body}`;
		})
		.join("\n\n");

	const template = language === "ja" ? RERANK_PROMPT_JA : RERANK_PROMPT_EN;
	const prompt = template.replace("{{Q}}", question).replace("{{CHUNKS}}", chunksText);

	try {
		const raw = await callLLM(prompt, {
			temperature: 0.1,
			maxTokens: 300,
			numCtx: 4096,
		});
		const parsed = extractJson<{ scores: RerankScore[] }>(raw);
		if (!parsed?.scores || !Array.isArray(parsed.scores)) return [];
		return parsed.scores
			.filter(
				(s) =>
					typeof s?.id === "number" &&
					typeof s?.score === "number" &&
					s.id >= 0 &&
					s.id < batch.length,
			)
			.map((s) => ({ id: s.id, score: Math.max(0, Math.min(5, s.score)) }));
	} catch (err) {
		console.warn("[reranker] batch scoring failed:", err);
		return [];
	}
}
