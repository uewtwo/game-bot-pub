import * as cheerio from "cheerio";
import { fetchWithCache } from "../../httpCache.js";
import { parallelCrawl } from "../../parallelCrawl.js";
import { extractSections } from "../../sectionExtractor.js";
import { extractTables } from "../../tableExtractor.js";
import type { ScrapedPage, WikiScraper } from "../../types.js";

const BASE_URL = "https://wikiwiki.jp/sts2";
const USER_AGENT = "GameBot/1.0 (wiki scraper for personal Discord bot)";
const MAX_PAGES = 2000;
const SLEEP_MS = 200;
const CONCURRENCY = 4;

export const wikiwikiScraper: WikiScraper = {
	id: "wikiwiki",
	game: "sts2",

	async scrape(): Promise<ScrapedPage[]> {
		const pages = await parallelCrawl({
			start: ["/"],
			concurrency: CONCURRENCY,
			maxPages: MAX_PAGES,
			sourceId: "wikiwiki",
			sleepMs: SLEEP_MS,
			scrape: scrapePage,
		});
		console.log(`[wikiwiki] Scraped ${pages.length} pages`);
		return pages;
	},
};

async function scrapePage(
	path: string,
): Promise<{ page: ScrapedPage | null; links: string[] } | null> {
	const url = `${BASE_URL}${path}`;
	const fetched = await fetchWithCache(url, {
		source: "wikiwiki",
		userAgent: USER_AGENT,
	});
	if (!fetched) return null;

	const $ = cheerio.load(fetched.html);

	const title = $("#content h1, .title, h1.title").first().text().trim();
	if (!title) return null;

	const links = extractLinks($);

	$(
		"nav, header, footer, .sidebar, .ad, script, style, .menubar, #menubar, .navi, .edit-button, .toolbar",
	).remove();

	const contentEl = $("#body, #content-body, .body, article").first();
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
			source: "wikiwiki",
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

		if (href.startsWith("/sts2/")) {
			const path = href.replace("/sts2", "").split("#")[0].split("?")[0];
			if (
				path &&
				!path.includes("cmd=") &&
				!path.endsWith(".png") &&
				!path.endsWith(".jpg")
			) {
				links.push(path || "/");
			}
		}
	});
	return [...new Set(links)];
}
