import { config } from "../config.js";

const MODEL_NAME = "snowflake-arctic-embed2";

export const EMBEDDING_DIM = 1024;

export type EmbedRole = "query" | "passage";

interface OllamaEmbedResponse {
	embeddings: number[][];
}

// arctic-embed2 supports 8192 but Ollama defaults batches to a much smaller
// effective context; set it explicitly so long chunks don't get rejected.
const OLLAMA_NUM_CTX = 8192;

async function callOllama(input: string | string[]): Promise<number[][]> {
	const res = await fetch(`${config.OLLAMA_URL}/api/embed`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({
			model: MODEL_NAME,
			input,
			options: { num_ctx: OLLAMA_NUM_CTX },
			truncate: true,
		}),
	});
	if (!res.ok) {
		const text = await res.text().catch(() => "");
		throw new Error(`Ollama embed failed (${res.status}): ${text}`);
	}
	const data = (await res.json()) as OllamaEmbedResponse;
	return data.embeddings;
}

export async function initEmbedder(): Promise<void> {
	console.log(`[embedder] Warming up model: ${MODEL_NAME}...`);
	const [v] = await callOllama("warmup");
	if (v.length !== EMBEDDING_DIM) {
		throw new Error(
			`[embedder] ${MODEL_NAME} returned dim ${v.length}, expected ${EMBEDDING_DIM}`,
		);
	}
	console.log(`[embedder] Model ready (dim=${EMBEDDING_DIM})`);
}

export async function embed(
	text: string,
	_role: EmbedRole = "query",
): Promise<number[]> {
	const [v] = await callOllama(text);
	return v;
}

export async function embedBatch(
	texts: string[],
	_role: EmbedRole = "passage",
	batchSize = 128,
): Promise<Array<number[] | null>> {
	const results: Array<number[] | null> = new Array(texts.length).fill(null);
	let failedCount = 0;
	for (let i = 0; i < texts.length; i += batchSize) {
		const end = Math.min(i + batchSize, texts.length);
		const slice = texts.slice(i, end);
		const vectors = await embedWithSkip(slice, i);
		for (let j = 0; j < vectors.length; j++) {
			results[i + j] = vectors[j];
			if (vectors[j] === null) failedCount++;
		}
		console.log(
			`[embedder] Embedded ${end}/${texts.length}${failedCount > 0 ? ` (${failedCount} skipped)` : ""}`,
		);
	}
	return results;
}

/**
 * Ollama が NaN を返して 500 で落ちたとき、原因 chunk を二分法で特定して skip する。
 * 成功した chunk は number[]、失敗した chunk は null を返す (呼び出し側で除外)。
 */
async function embedWithSkip(
	texts: string[],
	globalOffset: number,
): Promise<Array<number[] | null>> {
	if (texts.length === 0) return [];
	try {
		return await callOllama(texts);
	} catch (err) {
		if (texts.length === 1) {
			const preview = texts[0].slice(0, 120).replace(/\s+/g, " ");
			console.warn(
				`[embedder] Skip chunk #${globalOffset} (embed failed): "${preview}"`,
			);
			console.warn(`  reason: ${err instanceof Error ? err.message : err}`);
			return [null];
		}
		const mid = Math.floor(texts.length / 2);
		const left = await embedWithSkip(texts.slice(0, mid), globalOffset);
		const right = await embedWithSkip(texts.slice(mid), globalOffset + mid);
		return [...left, ...right];
	}
}
