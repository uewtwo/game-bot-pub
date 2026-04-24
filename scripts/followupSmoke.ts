import { loadContext, loadTurns } from "../src/rag/conversationStore.js";
import { ask } from "../src/rag/retriever.js";

async function main(): Promise<void> {
	const sessionKey = `smoke:followup:${Date.now()}`;
	console.log(`[smoke] sessionKey=${sessionKey}`);

	const turn1 = "守護者のステ補正を教えて";
	console.log(`\n[smoke] turn1 Q: ${turn1}`);
	const r1 = await ask(turn1, {
		game: "nightreign",
		language: "ja",
		sessionKey,
	});
	console.log(`[smoke] turn1 A:\n${r1.answer}\n`);

	// follow-up — キャラ名を書かず「じゃあお勧めの武器は？」で会話履歴から解決されるか。
	const turn2 = "じゃあお勧めの武器は？";
	console.log(`[smoke] turn2 Q: ${turn2}`);
	const r2 = await ask(turn2, {
		game: "nightreign",
		language: "ja",
		sessionKey,
	});
	console.log(`[smoke] turn2 A:\n${r2.answer}\n`);

	const stored = await loadTurns(sessionKey);
	const ctx = await loadContext(sessionKey);
	console.log(`[smoke] stored turns: ${stored.length}`);
	console.log(`[smoke] stored context:`, ctx);
}

main().catch((e) => {
	console.error(e);
	process.exit(1);
});
