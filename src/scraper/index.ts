import type { GameId } from "../config.js";
import { GAME_MODULES } from "../games/registry.js";
import type { ScrapedPage, WikiScraper } from "./types.js";

const scrapers: WikiScraper[] = GAME_MODULES.flatMap((m) => m.scrapers);

export async function scrapeAll(): Promise<ScrapedPage[]> {
	const allPages: ScrapedPage[] = [];

	for (const scraper of scrapers) {
		console.log(`[scraper] Starting ${scraper.id}...`);
		const pages = await scraper.scrape();
		allPages.push(...pages);
		console.log(`[scraper] ${scraper.id}: ${pages.length} pages`);
	}

	console.log(`[scraper] Total: ${allPages.length} pages`);
	return allPages;
}

export async function scrapeByGame(game: GameId): Promise<ScrapedPage[]> {
	const gamescrapers = scrapers.filter((s) => s.game === game);
	const allPages: ScrapedPage[] = [];

	for (const scraper of gamescrapers) {
		console.log(`[scraper] Starting ${scraper.id}...`);
		const pages = await scraper.scrape();
		allPages.push(...pages);
	}

	return allPages;
}

export type { ScrapedPage, ScrapedSection, WikiScraper } from "./types.js";
