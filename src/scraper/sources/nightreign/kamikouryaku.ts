import * as cheerio from "cheerio";
import { fetchWithCache } from "../../httpCache.js";
import { parallelCrawl } from "../../parallelCrawl.js";
import { extractSections } from "../../sectionExtractor.js";
import { extractTables } from "../../tableExtractor.js";
import type { ScrapedPage, WikiScraper } from "../../types.js";

const BASE_HOST = "https://kamikouryaku.net";
const BASE_PATH = "/nightreign_eldenring";
const BASE_URL = `${BASE_HOST}${BASE_PATH}`;
const USER_AGENT = "GameBot/1.0 (wiki scraper for personal Discord bot)";
const MAX_PAGES = 2000;
const SLEEP_MS = 200;
const CONCURRENCY = 4;

/** pukiwiki の内部コマンド ?cmd=, ?plugin=, ?act= を弾く。 */
const PUKIWIKI_COMMANDS = ["cmd=", "plugin=", "act="];

export const kamikouryakuScraper: WikiScraper = {
	id: "kamikouryaku",
	game: "nightreign",

	async scrape(): Promise<ScrapedPage[]> {
		const pages = await parallelCrawl({
			start: ["/"],
			concurrency: CONCURRENCY,
			maxPages: MAX_PAGES,
			sourceId: "kamikouryaku",
			sleepMs: SLEEP_MS,
			scrape: scrapePage,
		});
		console.log(`[kamikouryaku] Scraped ${pages.length} pages`);
		return pages;
	},
};

async function scrapePage(
	path: string,
): Promise<{ page: ScrapedPage | null; links: string[] } | null> {
	const url = `${BASE_URL}${path}`;
	const fetched = await fetchWithCache(url, {
		source: "kamikouryaku",
		userAgent: USER_AGENT,
	});
	if (!fetched) return null;

	const $ = cheerio.load(fetched.html);

	const title = $("h1, .article-title, title").first().text().trim();
	if (!title) return null;

	const links = extractLinks($);

	$("nav, header, footer, .sidebar, .ad, script, style, .breadcrumb").remove();

	const contentEl = $(
		".article-body, .wiki-content, #content, main, article",
	).first();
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
			game: "nightreign",
			source: "kamikouryaku",
			scrapedAt: new Date().toISOString(),
		},
		links,
	};
}

/**
 * pukiwiki は `?ページ名` という形でページを識別する。
 * 以前は `.split("?")[0]` でこのページ名まで削除していたため、
 * ルート 1 URL しかクロールできていなかった (B-2)。
 * 内部コマンド (`?cmd=…`, `?plugin=…`, `?act=…`) だけ弾き、
 * ページ名はクエリ文字列ごと残す。
 */
function extractLinks($: cheerio.CheerioAPI): string[] {
	const links: string[] = [];
	$("a[href]").each((_, el) => {
		const rawHref = $(el).attr("href");
		if (!rawHref) return;

		const normalized = normalizeHref(rawHref);
		if (!normalized) return;

		const path = stripFragment(normalized);
		if (!isPukiwikiPageHref(path)) return;
		if (isAsset(path)) return;

		links.push(path);
	});
	return [...new Set(links)];
}

function normalizeHref(href: string): string | null {
	if (href.startsWith(BASE_URL)) {
		return href.slice(BASE_HOST.length).replace(BASE_PATH, "") || "/";
	}
	if (href.startsWith(`${BASE_PATH}/`) || href === BASE_PATH) {
		return href.replace(BASE_PATH, "") || "/";
	}
	if (href.startsWith("/") && !href.startsWith("//")) {
		return null;
	}
	if (href.startsWith("?")) return href;
	if (href.startsWith("./")) return href.slice(1);
	return null;
}

function stripFragment(href: string): string {
	return href.split("#")[0];
}

function isPukiwikiPageHref(href: string): boolean {
	if (href === "/") return false;
	if (href.includes("?")) {
		const query = href.slice(href.indexOf("?") + 1);
		if (PUKIWIKI_COMMANDS.some((cmd) => query.startsWith(cmd))) return false;
	}
	return true;
}

function isAsset(href: string): boolean {
	return /\.(png|jpe?g|gif|svg|webp|ico|pdf|zip)$/i.test(href);
}
