import type { GameId } from "../config.js";
import type { ScrapedPage, WikiScraper } from "../scraper/types.js";

/**
 * 1 ゲーム分の RAG/構造化データ機能をまとめた抽象 module。
 * 新ゲーム追加時はこの interface を満たす module を `src/games/<gameId>/index.ts` に作り、
 * `src/games/registry.ts` で register するだけで ingest / scraper に自動配線される。
 */
export interface GameModule {
	id: GameId;
	scrapers: WikiScraper[];
	/**
	 * ingest 後に呼ばれ、構造化スナップショット (JSON) を更新する。
	 * 構造化データを持たないゲーム (scraper のみ) では no-op。
	 */
	extractDomain?(pages: ScrapedPage[]): Promise<void>;
	/**
	 * 質問中に現れそうな既知用語と、そのエイリアス展開を返す (hybrid search 用)。
	 */
	extractKnownTerms?(question: string): string[];
	expandQueryAliases?(question: string): string[];
}
