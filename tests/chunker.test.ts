import { describe, expect, it } from "vitest";
import { chunkPages } from "../src/scraper/chunker.js";
import type { ScrapedPage } from "../src/scraper/types.js";

const samplePage: ScrapedPage = {
	url: "https://example.test/page",
	title: "サンプルページ",
	content: "これはサンプルです。テスト用です。",
	sections: [
		{
			heading: "概要",
			content: "これは概要セクションです。二つ目の文です。",
			level: 2,
		},
	],
	tables: [],
	game: "nightreign",
	source: "test",
	scrapedAt: "2026-01-01T00:00:00Z",
};

describe("chunkPages", () => {
	it("各 chunk に UUID 形式の id が振られる (B-3 回帰防止)", () => {
		const chunks = chunkPages([samplePage]);
		expect(chunks.length).toBeGreaterThan(0);
		for (const c of chunks) {
			expect(c.id).toMatch(
				/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
			);
		}
	});

	it("同じ入力なら同じ id を返す (再実行で冪等な upsert が可能)", () => {
		const a = chunkPages([samplePage]);
		const b = chunkPages([samplePage]);
		expect(a.map((c) => c.id)).toEqual(b.map((c) => c.id));
	});

	it("メタデータに pageUrl と section が入る", () => {
		const chunks = chunkPages([samplePage]);
		const first = chunks[0];
		expect(first.metadata.pageUrl).toBe(samplePage.url);
		expect(first.metadata.section).toBe("概要");
	});
});
