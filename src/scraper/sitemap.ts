import * as cheerio from "cheerio";

/**
 * sitemap.xml (sitemap index 含む) を再帰的に辿り URL 一覧を返す。
 * 無い / エラーは null を返すので、呼び出し側で BFS フォールバック可能。
 */
export async function fetchSitemapUrls(
	sitemapUrl: string,
	userAgent: string,
	depth = 0,
): Promise<string[] | null> {
	if (depth > 3) return [];
	try {
		const res = await fetch(sitemapUrl, {
			headers: { "User-Agent": userAgent },
		});
		if (!res.ok) return null;
		const xml = await res.text();
		const $ = cheerio.load(xml, { xmlMode: true });

		const nested = $("sitemap > loc");
		if (nested.length > 0) {
			const all: string[] = [];
			for (const el of nested.toArray()) {
				const url = $(el).text().trim();
				if (!url) continue;
				const inner = await fetchSitemapUrls(url, userAgent, depth + 1);
				if (inner) all.push(...inner);
			}
			return all;
		}

		const urls = $("url > loc")
			.map((_, el) => $(el).text().trim())
			.get();
		return urls.filter(Boolean);
	} catch {
		return null;
	}
}
