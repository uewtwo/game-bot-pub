import type { GameId } from "../config.js";
import { ingest } from "./ingest.js";

for (const m of ["log", "warn", "error"] as const) {
	const orig = console[m].bind(console);
	console[m] = (...args: unknown[]) => {
		orig(`[${new Date().toISOString()}]`, ...args);
	};
}

const gameArg = process.argv[2] as GameId | undefined;

if (gameArg && gameArg !== "nightreign" && gameArg !== "sts2") {
	console.error("Usage: npm run ingest [nightreign|sts2]");
	process.exit(1);
}

ingest(gameArg).catch((err) => {
	console.error("[ingest] Fatal error:", err);
	process.exit(1);
});
