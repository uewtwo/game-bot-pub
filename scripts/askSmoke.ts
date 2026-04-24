import { ask } from "../src/rag/retriever.js";

async function main(): Promise<void> {
	const question = process.argv[2] ?? "エデレ相手にお勧めの大盾は？";
	console.log(`[smoke] Q: ${question}`);
	const t0 = Date.now();
	const result = await ask(question, { game: "nightreign", language: "ja" });
	const dt = ((Date.now() - t0) / 1000).toFixed(1);
	console.log(`\n[smoke] A (${dt}s):\n`);
	console.log(result.answer);
	console.log("\n[smoke] Sources:");
	for (const s of result.sources) {
		console.log(`  - ${s.title}${s.section ? ` > ${s.section}` : ""}`);
		console.log(`    ${s.url}  (score ${s.score.toFixed(3)})`);
	}
}

main().catch((e) => {
	console.error(e);
	process.exit(1);
});
