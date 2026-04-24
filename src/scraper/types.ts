import type { GameId } from "../config.js";

export interface ScrapedPage {
	url: string;
	title: string;
	content: string;
	sections: ScrapedSection[];
	tables: ScrapedTable[];
	game: GameId;
	source: string;
	scrapedAt: string;
}

export interface ScrapedSection {
	heading: string;
	content: string;
	level: number;
}

export interface ScrapedTable {
	caption?: string;
	/** 直前の見出し (h2-h4)。テーブルの文脈を判定するヒント。 */
	sectionHeading?: string;
	headers: string[];
	rows: string[][];
}

export interface WikiScraper {
	id: string;
	game: GameId;
	scrape(): Promise<ScrapedPage[]>;
}
