import type { GameId } from "../src/config.js";
import { GAME_MODULES } from "../src/games/registry.js";
import { scrapeByGame } from "../src/scraper/index.js";

async function main(): Promise<void> {
	const game = (process.argv[2] as GameId | undefined) ?? "nightreign";
	if (game !== "nightreign" && game !== "sts2") {
		console.error("Usage: npx tsx scripts/rebuildSnapshot.ts [nightreign|sts2]");
		process.exit(1);
	}
	console.log(`[snapshot] Scraping ${game} (HTTP cache enabled)...`);
	const pages = await scrapeByGame(game);
	console.log(`[snapshot] Scraped ${pages.length} pages`);
	const mod = GAME_MODULES.find((m) => m.id === game);
	if (!mod?.extractDomain) {
		console.log(`[snapshot] game ${game} has no extractDomain, nothing to do`);
		return;
	}
	await mod.extractDomain(pages);
	console.log("[snapshot] Done");
}

main().catch((e) => {
	console.error(e);
	process.exit(1);
});
