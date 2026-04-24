import { deterministicUuid } from "../utils/id.js";
import type { ScrapedPage } from "./types.js";

export interface Chunk {
	id: string;
	text: string;
	metadata: ChunkMetadata;
}

export interface ChunkMetadata {
	game: string;
	source: string;
	pageTitle: string;
	pageUrl: string;
	section?: string;
	patchVersion?: string;
	scrapedAt: string;
}

const CHUNK_SIZE = 500;
const CHUNK_OVERLAP = 80;
const VERSION_PATTERN = /(?:ver\.?|version|patch|v)\s*(\d+\.\d+(?:\.\d+)?)/gi;

const sentenceSegmenter = new Intl.Segmenter("ja", { granularity: "sentence" });

export function chunkPages(pages: ScrapedPage[]): Chunk[] {
	const chunks: Chunk[] = [];

	for (const page of pages) {
		const patchVersion = detectVersion(page.content);

		if (page.sections.length > 0) {
			for (const section of page.sections) {
				if (!section.content.trim()) continue;

				const sectionChunks = splitText(
					section.content,
					CHUNK_SIZE,
					CHUNK_OVERLAP,
				);
				for (let i = 0; i < sectionChunks.length; i++) {
					chunks.push({
						id: createChunkId(page, section.heading, i),
						text: formatChunk(page.title, section.heading, sectionChunks[i]),
						metadata: {
							game: page.game,
							source: page.source,
							pageTitle: page.title,
							pageUrl: page.url,
							section: section.heading,
							patchVersion,
							scrapedAt: page.scrapedAt,
						},
					});
				}
			}
		} else if (page.content.length > 0) {
			const pageChunks = splitText(page.content, CHUNK_SIZE, CHUNK_OVERLAP);
			for (let i = 0; i < pageChunks.length; i++) {
				chunks.push({
					id: createChunkId(page, "_full", i),
					text: formatChunk(page.title, undefined, pageChunks[i]),
					metadata: {
						game: page.game,
						source: page.source,
						pageTitle: page.title,
						pageUrl: page.url,
						patchVersion,
						scrapedAt: page.scrapedAt,
					},
				});
			}
		}
	}

	return deduplicateChunks(chunks);
}

function formatChunk(
	pageTitle: string,
	section: string | undefined,
	body: string,
): string {
	const header = section
		? `ページ: ${pageTitle} / セクション: ${section}`
		: `ページ: ${pageTitle}`;
	return `${header}\n内容: ${body}`;
}

function splitText(text: string, chunkSize: number, overlap: number): string[] {
	const trimmed = text.trim();
	if (trimmed.length === 0) return [];
	if (trimmed.length <= chunkSize) return [trimmed];

	const sentences = segmentSentences(trimmed);
	const chunks: string[] = [];
	let buffer = "";

	for (const sentence of sentences) {
		if (sentence.length === 0) continue;

		if ((buffer + sentence).length <= chunkSize) {
			buffer += sentence;
			continue;
		}

		if (buffer.length > 0) {
			chunks.push(buffer.trim());
			buffer = takeTail(buffer, overlap) + sentence;
		} else {
			// Single sentence longer than CHUNK_SIZE; hard-split.
			chunks.push(...hardSplit(sentence, chunkSize, overlap));
			buffer = "";
		}
	}

	if (buffer.trim().length > 0) {
		chunks.push(buffer.trim());
	}

	return chunks;
}

function segmentSentences(text: string): string[] {
	const result: string[] = [];
	for (const seg of sentenceSegmenter.segment(text)) {
		result.push(seg.segment);
	}
	return result.length > 0 ? result : [text];
}

function takeTail(text: string, overlap: number): string {
	if (overlap <= 0 || text.length <= overlap) return text;
	return text.slice(text.length - overlap);
}

function hardSplit(text: string, chunkSize: number, overlap: number): string[] {
	const chunks: string[] = [];
	let start = 0;
	while (start < text.length) {
		const end = Math.min(start + chunkSize, text.length);
		chunks.push(text.slice(start, end));
		if (end === text.length) break;
		start = end - overlap;
	}
	return chunks;
}

function detectVersion(content: string): string | undefined {
	const matches = [...content.matchAll(VERSION_PATTERN)];
	if (matches.length === 0) return undefined;
	return matches[matches.length - 1][1];
}

function createChunkId(
	page: ScrapedPage,
	section: string,
	index: number,
): string {
	const base = `${page.source}:${page.url}:${section}:${index}`;
	return deterministicUuid(base);
}

function deduplicateChunks(chunks: Chunk[]): Chunk[] {
	const seen = new Set<string>();
	return chunks.filter((chunk) => {
		const textKey = chunk.text.slice(0, 200);
		if (seen.has(textKey)) return false;
		seen.add(textKey);
		return true;
	});
}
