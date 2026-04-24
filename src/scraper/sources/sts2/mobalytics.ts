import * as cheerio from "cheerio";
import { fetchWithCache } from "../../httpCache.js";
import { parallelCrawl } from "../../parallelCrawl.js";
import { extractSections } from "../../sectionExtractor.js";
import { fetchSitemapUrls } from "../../sitemap.js";
import { extractTables } from "../../tableExtractor.js";
import type { ScrapedPage, WikiScraper } from "../../types.js";

const BASE_URL = "https://mobalytics.gg";
const SITEMAP_URL = `${BASE_URL}/sitemap.xml`;
const WIKI_PREFIX = "/slay-the-spire-2/wiki";
const USER_AGENT = "GameBot/1.0 (wiki scraper for personal Discord bot)";
const MAX_PAGES = 2000;
const SLEEP_MS = 800;
const CONCURRENCY = 2;

export const mobalyticsScraper: WikiScraper = {
	id: "mobalytics",
	game: "sts2",

	async scrape(): Promise<ScrapedPage[]> {
		const sitemapUrls = await fetchSitemapUrls(SITEMAP_URL, USER_AGENT);
		const seeds =
			sitemapUrls && sitemapUrls.length > 0
				? sitemapUrls
						.filter((u) => u.startsWith(`${BASE_URL}${WIKI_PREFIX}`))
						.map((u) => u.slice(BASE_URL.length))
				: [WIKI_PREFIX];

		if (sitemapUrls && sitemapUrls.length > 0) {
			console.log(
				`[mobalytics] sitemap.xml から ${seeds.length} URL 取得 (total ${sitemapUrls.length})`,
			);
		}

		const pages = await parallelCrawl({
			start: seeds.length > 0 ? seeds : [WIKI_PREFIX],
			concurrency: CONCURRENCY,
			maxPages: MAX_PAGES,
			sourceId: "mobalytics",
			sleepMs: SLEEP_MS,
			scrape: scrapePage,
		});

		console.log(`[mobalytics] Scraped ${pages.length} pages`);
		return pages;
	},
};

async function scrapePage(
	path: string,
): Promise<{ page: ScrapedPage | null; links: string[] } | null> {
	const url = `${BASE_URL}${path}`;
	const fetched = await fetchWithCache(url, {
		source: "mobalytics",
		userAgent: USER_AGENT,
	});
	if (!fetched) return null;

	const $ = cheerio.load(fetched.html);

	const title = $("h1").first().text().trim();
	if (!title) return null;

	const links = extractLinks($);

	$(
		"nav, header, footer, .sidebar, script, style, .ad-wrapper, .cookie-banner",
	).remove();

	const contentEl = $("main, article, .wiki-content, .content").first();
	if (contentEl.length === 0) return { page: null, links };

	const sections = extractSections($, contentEl);
	const tables = extractTables($, contentEl);
	const content = contentEl.text().replace(/\s+/g, " ").trim();
	if (!content) return { page: null, links };

	return {
		page: {
			url,
			title,
			content,
			sections,
			tables,
			game: "sts2",
			source: "mobalytics",
			scrapedAt: new Date().toISOString(),
		},
		links,
	};
}

function extractLinks($: cheerio.CheerioAPI): string[] {
	const links: string[] = [];
	$("a[href]").each((_, el) => {
		const href = $(el).attr("href");
		if (!href) return;

		if (href.startsWith(WIKI_PREFIX)) {
			const path = href.split("#")[0].split("?")[0];
			if (path && path !== WIKI_PREFIX) {
				links.push(path);
			}
		}
	});
	return [...new Set(links)];
}
