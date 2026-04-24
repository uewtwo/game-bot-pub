import * as cheerio from "cheerio";
import { fetchWithCache } from "../../httpCache.js";
import { parallelCrawl } from "../../parallelCrawl.js";
import { extractSections } from "../../sectionExtractor.js";
import { fetchSitemapUrls } from "../../sitemap.js";
import { extractTables } from "../../tableExtractor.js";
import type { ScrapedPage, WikiScraper } from "../../types.js";

const BASE_URL = "https://eldenringnightreign.wiki.fextralife.com";
const SITEMAP_URL = `${BASE_URL}/sitemap.xml`;
const WIKI_PATH_PREFIX = "/";
const USER_AGENT = "GameBot/1.0 (wiki scraper for personal Discord bot)";
const MAX_PAGES = 2000;
const SLEEP_MS = 200;
const CONCURRENCY = 4;

export const fextralifeScraper: WikiScraper = {
	id: "fextralife",
	game: "nightreign",

	async scrape(): Promise<ScrapedPage[]> {
		const sitemapUrls = await fetchSitemapUrls(SITEMAP_URL, USER_AGENT);
		const seeds =
			sitemapUrls && sitemapUrls.length > 0
				? sitemapUrls
						.filter((u) => u.startsWith(BASE_URL))
						.map((u) => u.slice(BASE_URL.length) || "/")
				: ["/Elden+Ring+Nightreign+Wiki"];

		if (sitemapUrls && sitemapUrls.length > 0) {
			console.log(
				`[fextralife] sitemap.xml から ${sitemapUrls.length} URL 取得`,
			);
		}

		const pages = await parallelCrawl({
			start: seeds,
			concurrency: CONCURRENCY,
			maxPages: MAX_PAGES,
			sourceId: "fextralife",
			sleepMs: SLEEP_MS,
			scrape: scrapePage,
		});

		console.log(`[fextralife] Scraped ${pages.length} pages`);
		return pages;
	},
};

async function scrapePage(
	path: string,
): Promise<{ page: ScrapedPage | null; links: string[] } | null> {
	const url = `${BASE_URL}${path}`;
	const fetched = await fetchWithCache(url, {
		source: "fextralife",
		userAgent: USER_AGENT,
	});
	if (!fetched) return null;

	const $ = cheerio.load(fetched.html);

	const title = $(
		'h1[itemprop="headline"], .wiki-content h1, #wiki-content-block h1, h1',
	)
		.first()
		.text()
		.trim();
	if (!title) return null;

	const links = extractLinksFromHtml($);

	$(
		"nav, .sidebar, .ad-container, script, style, .wiki-sidebar, #sidebar, .comments-section, .wiki-header, footer",
	).remove();

	const contentEl = $(".wiki-content, #wiki-content-block").first();
	if (contentEl.length === 0) return { page: null, links };

	const sections = extractSections($, contentEl);
	const tables = extractTables($, contentEl);
	const content = contentEl.text().replace(/\s+/g, " ").trim();

	return {
		page: {
			url,
			title,
			content,
			sections,
			tables,
			game: "nightreign",
			source: "fextralife",
			scrapedAt: new Date().toISOString(),
		},
		links,
	};
}

function extractLinksFromHtml($: cheerio.CheerioAPI): string[] {
	const links: string[] = [];
	$("a[href]").each((_, el) => {
		const href = $(el).attr("href");
		if (!href) return;

		if (href.startsWith(WIKI_PATH_PREFIX) && !href.startsWith("//")) {
			const path = href.split("#")[0].split("?")[0];
			if (
				path &&
				path !== "/" &&
				!path.includes("file:") &&
				!path.endsWith(".png") &&
				!path.endsWith(".jpg") &&
				!path.endsWith(".gif")
			) {
				links.push(path);
			}
		}
	});
	return [...new Set(links)];
}
