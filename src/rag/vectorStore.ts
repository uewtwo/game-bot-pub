import { QdrantClient } from "@qdrant/js-client-rest";
import { config } from "../config.js";
import type { Chunk } from "../scraper/chunker.js";
import { EMBEDDING_DIM } from "./embedder.js";

const COLLECTION_NAME = "game_wiki";

let client: QdrantClient | null = null;

export function getClient(): QdrantClient {
	if (!client) {
		client = new QdrantClient({ url: config.QDRANT_URL });
	}
	return client;
}

export async function ensureCollection(): Promise<void> {
	const qdrant = getClient();

	const collections = await qdrant.getCollections();
	const exists = collections.collections.some(
		(c) => c.name === COLLECTION_NAME,
	);

	if (exists) {
		const info = await qdrant.getCollection(COLLECTION_NAME);
		// biome-ignore lint/suspicious/noExplicitAny: Qdrant client types lack union for named/unnamed vectors
		const vec = (info.config?.params as any)?.vectors;
		const currentSize =
			typeof vec?.size === "number" ? vec.size : undefined;
		if (currentSize !== undefined && currentSize !== EMBEDDING_DIM) {
			console.log(
				`[vectorStore] Dim mismatch (was ${currentSize}, want ${EMBEDDING_DIM}) — recreating collection`,
			);
			await qdrant.deleteCollection(COLLECTION_NAME);
			await createCollectionWithIndexes(qdrant);
			return;
		}
		console.log(`[vectorStore] Collection ${COLLECTION_NAME} already exists`);
	} else {
		await createCollectionWithIndexes(qdrant);
	}

	await ensureTextIndex(qdrant);
}

async function createCollectionWithIndexes(
	qdrant: QdrantClient,
): Promise<void> {
	await qdrant.createCollection(COLLECTION_NAME, {
		vectors: { size: EMBEDDING_DIM, distance: "Cosine" },
	});
	console.log(
		`[vectorStore] Created collection: ${COLLECTION_NAME} (dim=${EMBEDDING_DIM})`,
	);
	await qdrant.createPayloadIndex(COLLECTION_NAME, {
		field_name: "game",
		field_schema: "keyword",
	});
	await qdrant.createPayloadIndex(COLLECTION_NAME, {
		field_name: "source",
		field_schema: "keyword",
	});
	await qdrant.createPayloadIndex(COLLECTION_NAME, {
		field_name: "patchVersion",
		field_schema: "keyword",
	});
	await ensureTextIndex(qdrant);
}

async function ensureTextIndex(qdrant: QdrantClient): Promise<void> {
	try {
		await qdrant.createPayloadIndex(COLLECTION_NAME, {
			field_name: "text",
			field_schema: {
				type: "text",
				tokenizer: "multilingual",
				min_token_len: 1,
				max_token_len: 32,
				lowercase: true,
			},
		});
		console.log("[vectorStore] Ensured full-text index on 'text'");
	} catch (err) {
		// Idempotency: ignore "already exists" errors.
		const message = err instanceof Error ? err.message : String(err);
		if (!/already exists|exists/i.test(message)) {
			throw err;
		}
	}
}

// Scraped HTML occasionally contains lone UTF-16 surrogates that break JSON.
const LONE_SURROGATE =
	/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

function sanitizeString(s: string): string {
	return s.replace(LONE_SURROGATE, "");
}

function sanitizePayload(
	payload: Record<string, unknown>,
): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(payload)) {
		out[k] = typeof v === "string" ? sanitizeString(v) : v;
	}
	return out;
}

type Point = {
	id: string;
	vector: number[];
	payload: Record<string, unknown>;
};

export async function upsertChunks(
	chunks: Chunk[],
	embeddings: number[][],
): Promise<void> {
	const qdrant = getClient();
	const batchSize = 100;
	let upserted = 0;
	for (let i = 0; i < chunks.length; i += batchSize) {
		const batchChunks = chunks.slice(i, i + batchSize);
		const batchEmbeddings = embeddings.slice(i, i + batchSize);

		const points: Point[] = batchChunks.map((chunk, j) => ({
			id: chunk.id,
			vector: batchEmbeddings[j],
			payload: sanitizePayload({
				text: sanitizeString(chunk.text),
				...chunk.metadata,
			}),
		}));

		upserted += await upsertWithSkip(qdrant, points, i);
		console.log(
			`[vectorStore] Upserted ${Math.min(i + batchSize, chunks.length)}/${chunks.length} chunks (${upserted} succeeded)`,
		);
	}
}

// Upsert a batch; if Qdrant rejects it, bisect to isolate the bad point and skip it.
async function upsertWithSkip(
	qdrant: QdrantClient,
	points: Point[],
	globalOffset: number,
): Promise<number> {
	if (points.length === 0) return 0;
	try {
		await qdrant.upsert(COLLECTION_NAME, { points });
		return points.length;
	} catch (err) {
		if (points.length === 1) {
			const preview = (points[0].payload.text as string | undefined)
				?.slice(0, 120)
				.replace(/\s+/g, " ");
			console.warn(
				`[vectorStore] Skip chunk #${globalOffset} (upsert failed): "${preview}"`,
			);
			console.warn(`  reason: ${err instanceof Error ? err.message : err}`);
			return 0;
		}
		const mid = Math.floor(points.length / 2);
		const left = await upsertWithSkip(
			qdrant,
			points.slice(0, mid),
			globalOffset,
		);
		const right = await upsertWithSkip(
			qdrant,
			points.slice(mid),
			globalOffset + mid,
		);
		return left + right;
	}
}

export interface SearchResult {
	text: string;
	score: number;
	metadata: {
		game: string;
		source: string;
		pageTitle: string;
		pageUrl: string;
		section?: string;
		patchVersion?: string;
		scrapedAt: string;
	};
}

export async function search(
	queryEmbedding: number[],
	options: {
		game?: string;
		patchVersion?: string;
		limit?: number;
	} = {},
): Promise<SearchResult[]> {
	const qdrant = getClient();
	const { game, patchVersion, limit = 5 } = options;

	// Build filter
	const must: Array<Record<string, unknown>> = [];
	if (game) {
		must.push({ key: "game", match: { value: game } });
	}
	if (patchVersion) {
		must.push({ key: "patchVersion", match: { value: patchVersion } });
	}

	const results = await qdrant.search(COLLECTION_NAME, {
		vector: queryEmbedding,
		limit,
		with_payload: true,
		filter: must.length > 0 ? { must } : undefined,
	});

	return results.map((r) => {
		const payload = r.payload as Record<string, unknown>;
		return {
			text: payload.text as string,
			score: r.score,
			metadata: {
				game: payload.game as string,
				source: payload.source as string,
				pageTitle: payload.pageTitle as string,
				pageUrl: payload.pageUrl as string,
				section: payload.section as string | undefined,
				patchVersion: payload.patchVersion as string | undefined,
				scrapedAt: payload.scrapedAt as string,
			},
		};
	});
}

/**
 * キーワードベースの全文検索。マルチリンガルトークナイザに依存。
 * Qdrant の `scroll` でフィルタを掛け、ヒット順位ベースのスコアを返す。
 *
 * keywords: いずれかにマッチすれば候補 (OR)。空配列なら何も返さない。
 */
export async function keywordSearch(
	keywords: string[],
	options: {
		game?: string;
		patchVersion?: string;
		limit?: number;
	} = {},
): Promise<SearchResult[]> {
	if (keywords.length === 0) return [];

	const qdrant = getClient();
	const { game, patchVersion, limit = 10 } = options;

	const must: Array<Record<string, unknown>> = [];
	if (game) {
		must.push({ key: "game", match: { value: game } });
	}
	if (patchVersion) {
		must.push({ key: "patchVersion", match: { value: patchVersion } });
	}

	const should = keywords.map((kw) => ({
		key: "text",
		match: { text: kw },
	}));

	const result = await qdrant.scroll(COLLECTION_NAME, {
		filter: { must, should },
		limit,
		with_payload: true,
		with_vector: false,
	});

	return result.points.map((p, idx) => {
		const payload = p.payload as Record<string, unknown>;
		// scroll は score を返さないので順位ベースで疑似スコア付与 (RRF 用)。
		return {
			text: payload.text as string,
			score: 1 - idx / Math.max(limit, 1),
			metadata: {
				game: payload.game as string,
				source: payload.source as string,
				pageTitle: payload.pageTitle as string,
				pageUrl: payload.pageUrl as string,
				section: payload.section as string | undefined,
				patchVersion: payload.patchVersion as string | undefined,
				scrapedAt: payload.scrapedAt as string,
			},
		};
	});
}

export async function deleteByGame(game: string): Promise<void> {
	const qdrant = getClient();
	await qdrant.delete(COLLECTION_NAME, {
		filter: {
			must: [{ key: "game", match: { value: game } }],
		},
	});
	console.log(`[vectorStore] Deleted all chunks for game: ${game}`);
}

