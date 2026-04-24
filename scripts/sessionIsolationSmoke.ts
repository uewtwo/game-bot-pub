import { loadTurns } from "../src/rag/conversationStore.js";
import { ask } from "../src/rag/retriever.js";

/**
 * /ask 経路では sessionKey を共有していても履歴が継がれないことを検証する。
 * 実運用上の問題: 「直前の /ask が追跡者だったので次の /ask (グノスター) に追跡者文脈が混じる」
 */
async function main(): Promise<void> {
	const sessionKey = `smoke:isolation:${Date.now()}`;
	console.log(`[smoke] sessionKey=${sessionKey}`);

	// ターン 1: 追跡者についての質問 (履歴に残る)
	const q1 = "追跡者のステ補正を教えて";
	console.log(`\n[smoke] /ask #1 Q: ${q1}`);
	const r1 = await ask(q1, {
		game: "nightreign",
		language: "ja",
		sessionKey,
		resetHistory: true,
		useHistory: false,
	});
	console.log(`[smoke] A1: ${r1.answer.slice(0, 200)}...\n`);

	// ターン 2: 別キャラに言及しない自然文 → 本来これは独立な新規質問として処理されるべき
	const q2 = "グノスターに対してお勧めの武器は？";
	console.log(`[smoke] /ask #2 Q: ${q2}`);
	const r2 = await ask(q2, {
		game: "nightreign",
		language: "ja",
		sessionKey,
		resetHistory: true,
		useHistory: false,
	});
	console.log(`[smoke] A2: ${r2.answer.slice(0, 600)}...\n`);

	// 履歴が各 /ask で 1 ターンだけになっているはず (前ターンが残っていれば 2+)
	const remaining = await loadTurns(sessionKey);
	console.log(`[smoke] stored turns after two /asks = ${remaining.length} (expect 1: reset + new turn)`);
	for (const t of remaining) {
		console.log(`  - ${t.ts}: ${t.question}`);
	}

	const leak = r2.answer.includes("追跡者");
	console.log(
		`\n[smoke] 追跡者 leak check: ${leak ? "!! LEAK: 回答に追跡者が混入" : "OK: 追跡者は混入していない"}`,
	);
}

main().catch((e) => {
	console.error(e);
	process.exit(1);
});
