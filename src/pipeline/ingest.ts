import type { GameId } from "../config.js";
import { GAME_MODULES } from "../games/registry.js";
import { embedBatch, initEmbedder } from "../rag/embedder.js";
import {
	deleteByGame,
	ensureCollection,
	upsertChunks,
} from "../rag/vectorStore.js";
import { chunkPages } from "../scraper/chunker.js";
import { scrapeAll, scrapeByGame } from "../scraper/index.js";
import type { ScrapedPage } from "../scraper/types.js";

export async function ingest(game?: GameId): Promise<void> {
	console.log("[ingest] Starting data pipeline...");

	// Initialize embedding model
	await initEmbedder();

	// Ensure Qdrant collection exists
	await ensureCollection();

	// Scrape wiki pages
	console.log("[ingest] Scraping wiki pages...");
	const pages = game ? await scrapeByGame(game) : await scrapeAll();
	console.log(`[ingest] Scraped ${pages.length} pages`);

	if (pages.length === 0) {
		console.log("[ingest] No pages to process");
		return;
	}

	// Chunk pages
	console.log("[ingest] Chunking pages...");
	const chunks = chunkPages(pages);
	console.log(`[ingest] Created ${chunks.length} chunks`);

	// Generate embeddings. Some chunks may fail (bge-m3 occasionally returns NaN);
	// embedBatch returns null for those and we drop them here so Qdrant stays sane.
	console.log("[ingest] Generating embeddings...");
	const texts = chunks.map((c) => c.text);
	const maybeEmbeddings = await embedBatch(texts);
	const keptChunks: typeof chunks = [];
	const keptEmbeddings: number[][] = [];
	for (let i = 0; i < chunks.length; i++) {
		const v = maybeEmbeddings[i];
		if (v) {
			keptChunks.push(chunks[i]);
			keptEmbeddings.push(v);
		}
	}
	const dropped = chunks.length - keptChunks.length;
	console.log(
		`[ingest] Generated ${keptEmbeddings.length} embeddings${dropped > 0 ? ` (${dropped} chunks skipped)` : ""}`,
	);

	// Clear existing data for the game(s) being updated
	if (game) {
		await deleteByGame(game);
	} else {
		await deleteByGame("nightreign");
		await deleteByGame("sts2");
	}

	// Upsert to Qdrant
	console.log("[ingest] Uploading to vector store...");
	await upsertChunks(keptChunks, keptEmbeddings);

	// Domain structured extraction: 各 game module の extractDomain を順に呼ぶ。
	await runDomainExtraction(pages, game);

	console.log("[ingest] Pipeline complete!");
}

async function runDomainExtraction(
	pages: ScrapedPage[],
	game: GameId | undefined,
): Promise<void> {
	for (const module of GAME_MODULES) {
		if (game && module.id !== game) continue;
		if (!module.extractDomain) continue;
		await module.extractDomain(pages);
	}
}

