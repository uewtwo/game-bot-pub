import { callLLM } from "./llm.js";

const HYDE_PROMPT_JA = `あなたはゲーム攻略 Wiki のライターです。以下の質問に対する回答を、まるで Wiki の一段落を抜粋したかのように 3〜5 文で書いてください。固有名詞・ステータス名・武器カテゴリはそのまま日本語で残し、実在しない情報でも「仮に Wiki に書かれていたら」という前提で補完して構いません。前置き・見出しは不要で、段落のみを出力してください。

質問: {{Q}}

回答:`;

const HYDE_PROMPT_EN = `You are a game strategy wiki writer. Write a 3-5 sentence hypothetical wiki-style passage answering the question below. Preserve proper nouns, stat names, and weapon category names. Speculate if needed — this draft will be used only for semantic retrieval. Output the paragraph only, without preamble.

Question: {{Q}}

Answer:`;

/**
 * Hypothetical Document Embeddings: 質問を「仮想回答」に書き換えることで
 * 検索時の埋め込み空間を回答側に寄せる。Ollama が使えないとき / エラー時は null。
 * 呼び出し側は null ならスキップして通常の質問埋め込みで検索する。
 */
export async function generateHypotheticalAnswer(
	question: string,
	language: "ja" | "en" = "ja",
): Promise<string | null> {
	const template = language === "ja" ? HYDE_PROMPT_JA : HYDE_PROMPT_EN;
	const prompt = template.replace("{{Q}}", question);

	try {
		const text = await callLLM(prompt, {
			temperature: 0.5,
			topP: 0.9,
			maxTokens: 256,
			numCtx: 2048,
		});
		const trimmed = text?.trim();
		return trimmed && trimmed.length > 0 ? trimmed : null;
	} catch {
		return null;
	}
}
