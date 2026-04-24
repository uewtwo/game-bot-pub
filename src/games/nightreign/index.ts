import {
	extractCharacters,
	extractWeapons,
} from "../../domain/nightreign/extractors.js";
import { buildSnapshot, saveSnapshot } from "../../domain/nightreign/store.js";
import { expandQueryAliases, extractKnownTerms } from "../../rag/aliases.js";
import { fextralifeScraper } from "../../scraper/sources/nightreign/fextralife.js";
import { kamikouryakuScraper } from "../../scraper/sources/nightreign/kamikouryaku.js";
import type { ScrapedPage } from "../../scraper/types.js";
import type { GameModule } from "../types.js";

export const nightreignModule: GameModule = {
	id: "nightreign",
	scrapers: [fextralifeScraper, kamikouryakuScraper],
	async extractDomain(pages: ScrapedPage[]) {
		const ownPages = pages.filter((p) => p.game === "nightreign");
		if (ownPages.length === 0) return;
		const characters = extractCharacters(ownPages);
		const weapons = extractWeapons(ownPages);
		console.log(
			`[nightreign] Extracted ${characters.length} characters, ${weapons.length} weapons`,
		);
		await saveSnapshot(buildSnapshot(characters, weapons));
	},
	extractKnownTerms,
	expandQueryAliases,
};
