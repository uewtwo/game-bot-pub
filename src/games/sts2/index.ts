import { mobalyticsScraper } from "../../scraper/sources/sts2/mobalytics.js";
import { wikiwikiScraper } from "../../scraper/sources/sts2/wikiwiki.js";
import type { GameModule } from "../types.js";

/**
 * sts2 は scraper のみ実装済み。domain 抽出は未対応 (no-op)。
 * 構造化ツールが必要になったら nightreign と同じ粒度で実装する。
 */
export const sts2Module: GameModule = {
	id: "sts2",
	scrapers: [wikiwikiScraper, mobalyticsScraper],
};
