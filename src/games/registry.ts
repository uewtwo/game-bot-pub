import type { GameId } from "../config.js";
import { nightreignModule } from "./nightreign/index.js";
import { sts2Module } from "./sts2/index.js";
import type { GameModule } from "./types.js";

/**
 * 新ゲームを足すときはこの配列に module を 1 行追加するだけ。
 * ingest / scraper / router はすべてこの registry を経由する。
 */
export const GAME_MODULES: GameModule[] = [nightreignModule, sts2Module];

export function getGameModule(game: GameId): GameModule | undefined {
	return GAME_MODULES.find((m) => m.id === game);
}
