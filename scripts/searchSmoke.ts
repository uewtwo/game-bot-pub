import { embed, initEmbedder } from "../src/rag/embedder.js";
import { keywordSearch, search } from "../src/rag/vectorStore.js";

async function main(): Promise<void> {
	const q = process.argv[2] ?? "グラディウスの弱点";
	console.log(`[search-smoke] Q: ${q}\n`);

	await initEmbedder();
	const emb = await embed(q, "query");

	const [vec, kw] = await Promise.all([
		search(emb, { game: "nightreign", limit: 5 }),
		keywordSearch([q], { game: "nightreign", limit: 5 }),
	]);

	console.log("=== vector top 5 ===");
	for (const r of vec) {
		console.log(
			` - ${r.metadata.pageTitle}${r.metadata.section ? ` > ${r.metadata.section}` : ""}  [${r.score.toFixed(3)}]`,
		);
		console.log(`   ${r.metadata.pageUrl}`);
		console.log(`   ${r.text.slice(0, 300).replace(/\n/g, " ")}`);
	}
	console.log("\n=== keyword top 5 ===");
	for (const r of kw) {
		console.log(
			` - ${r.metadata.pageTitle}${r.metadata.section ? ` > ${r.metadata.section}` : ""}  [${r.score.toFixed(3)}]`,
		);
		console.log(`   ${r.metadata.pageUrl}`);
		console.log(`   ${r.text.slice(0, 300).replace(/\n/g, " ")}`);
	}
}

main().catch((e) => {
	console.error(e);
	process.exit(1);
});
