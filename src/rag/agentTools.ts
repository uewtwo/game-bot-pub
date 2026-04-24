import type { GameId } from "../config.js";
import { ALL_JA_CATEGORIES, matchCategory } from "../domain/nightreign/weaponTaxonomy.js";
import { expandQueryAliases, extractKnownTerms } from "./aliases.js";
import { normalizeChunkText } from "./chunkNormalizer.js";
import { embed } from "./embedder.js";
import { generateHypotheticalAnswer } from "./hyde.js";
import type { ToolSchema } from "./llm.js";
import { parseExcludes } from "./negationParser.js";
import { rerank } from "./reranker.js";
import {
	findWeapons,
	getCharacterStats,
	getWeapon,
	listWeaponsByCategory,
} from "./tools.js";
import type { StatKey, Weapon } from "../domain/nightreign/types.js";
import { keywordSearch, type SearchResult, search } from "./vectorStore.js";

export interface AgentToolContext {
	game?: GameId;
	patchVersion?: string;
	language: "ja" | "en";
	/** search_wiki 呼び出しで収集された raw SearchResult (重複除去は呼び出し側) */
	collectedSources: SearchResult[];
}

export const AGENT_TOOL_SCHEMAS: ToolSchema[] = [
	{
		type: "function",
		function: {
			name: "get_character",
			description:
				"Nightfarer キャラクター 8 体のいずれかのステ補正 (筋/技/知/信/神) を取得する。name は enum の日本語名を正確に指定。",
			parameters: {
				type: "object",
				properties: {
					name: {
						type: "string",
						enum: [
							"追跡者",
							"守護者",
							"鉄の眼",
							"復讐者",
							"執行者",
							"隠者",
							"無頼漢",
							"無垢なる乙女",
						],
						description: "キャラクター名 (8 体の日本語名のいずれか)",
					},
				},
				required: ["name"],
			},
		},
	},
	{
		type: "function",
		function: {
			name: "get_weapon",
			description: "武器 1 件を名前で取得する。完全一致を優先し、無ければ部分一致。",
			parameters: {
				type: "object",
				properties: {
					name: {
						type: "string",
						description: "武器名 (例: 星砕きの大剣)",
					},
				},
				required: ["name"],
			},
		},
	},
	{
		type: "function",
		function: {
			name: "list_weapons_by_category",
			description:
				"武器カテゴリに属する武器を全件返す。category には下記 enum のいずれかの日本語カテゴリ名を正確に指定する (英名も受け付けるが enum 値を優先)。",
			parameters: {
				type: "object",
				properties: {
					category: {
						type: "string",
						enum: [...ALL_JA_CATEGORIES],
						description: "武器カテゴリの日本語名",
					},
				},
				required: ["category"],
			},
		},
	},
	{
		type: "function",
		function: {
			name: "find_weapons",
			description:
				"武器を条件付きで検索する。typeIncludes でカテゴリ絞り込み、sortByScaling で指定ステ補正の高い順、minGrade で最低ランク、excludeSorcery/excludeIncantation で杖・聖印除外。",
			parameters: {
				type: "object",
				properties: {
					typeIncludes: {
						type: "array",
						items: { type: "string", enum: [...ALL_JA_CATEGORIES] },
						description: "含めるカテゴリ (OR 判定、例: [\"曲剣\"])",
					},
					typeExcludes: {
						type: "array",
						items: { type: "string", enum: [...ALL_JA_CATEGORIES] },
						description: "除外するカテゴリ (OR 判定)",
					},
					sortByScaling: {
						type: "array",
						items: {
							type: "string",
							enum: ["str", "dex", "int", "fai", "arc"],
						},
						description: "補正ステータス (複数指定時は最良ランクでソート)",
					},
					minGrade: {
						type: "string",
						enum: ["S", "A", "B", "C", "D", "E"],
						description: "sortByScaling の最良ランクに対する最低ランク閾値",
					},
					excludeSorcery: {
						type: "boolean",
						description: "魔術発動装備 (杖) を除外",
					},
					excludeIncantation: {
						type: "boolean",
						description: "祈祷発動装備 (聖印) を除外",
					},
					topN: {
						type: "number",
						description: "上位 N 件 (デフォルト 10)",
					},
				},
			},
		},
	},
	{
		type: "function",
		function: {
			name: "search_wiki",
			description:
				"Wiki 本文を自然言語で検索する。構造化ツールで答えられない質問 (例: スキル説明, 戦略, 敵攻撃パターン) に使う。戻り値は抜粋と出典 URL のリスト。",
			parameters: {
				type: "object",
				properties: {
					query: {
						type: "string",
						description: "検索クエリ (自然言語 OK)",
					},
					topK: {
						type: "number",
						description: "返す件数 (デフォルト 5)",
					},
				},
				required: ["query"],
			},
		},
	},
];

const RRF_K = 60;
const PER_QUERY_CANDIDATE_POOL = 20;
const RERANK_KEEP_PER_QUERY = 5;
const VALID_STATS: ReadonlyArray<StatKey> = ["str", "dex", "int", "fai", "arc"];

type ToolHandler = (
	args: Record<string, unknown>,
	ctx: AgentToolContext,
) => Promise<unknown>;

const HANDLERS: Record<string, ToolHandler> = {
	get_character: async (args) => {
		const name = typeof args.name === "string" ? args.name : "";
		if (!name) return { error: "name is required" };
		const stats = await getCharacterStats(name);
		if (!stats) return { error: `character not found: ${name}` };
		return {
			name: stats.name,
			aliases: stats.aliases,
			scaling: stats.scaling,
			source: { url: stats.sourceUrl, label: stats.sourceLabel },
		};
	},

	get_weapon: async (args) => {
		const name = typeof args.name === "string" ? args.name : "";
		if (!name) return { error: "name is required" };
		const w = await getWeapon(name);
		if (!w) return { error: `weapon not found: ${name}` };
		return weaponToJson(w);
	},

	list_weapons_by_category: async (args) => {
		const raw = typeof args.category === "string" ? args.category : "";
		if (!raw) return { error: "category is required" };
		const normalized = matchCategory(raw) ?? raw;
		const weapons = await listWeaponsByCategory(normalized);
		return {
			category: normalized,
			count: weapons.length,
			weapons: weapons.map(weaponToJson),
		};
	},

	find_weapons: async (args) => {
		const typeIncludes = normalizeCategoryList(args.typeIncludes);
		const typeExcludes = normalizeCategoryList(args.typeExcludes);
		const sortByScaling = normalizeStatList(args.sortByScaling);
		const minGrade = isGrade(args.minGrade) ? args.minGrade : undefined;
		const excludeSorcery =
			typeof args.excludeSorcery === "boolean" ? args.excludeSorcery : undefined;
		const excludeIncantation =
			typeof args.excludeIncantation === "boolean"
				? args.excludeIncantation
				: undefined;
		const topN = typeof args.topN === "number" ? args.topN : undefined;

		const weapons = await findWeapons({
			typeIncludes,
			typeExcludes,
			sortByScaling,
			minGrade,
			excludeSorcery,
			excludeIncantation,
			topN,
		});

		return {
			count: weapons.length,
			weapons: weapons.map(weaponToJson),
		};
	},

	search_wiki: async (args, ctx) => {
		const query = typeof args.query === "string" ? args.query : "";
		if (!query) return { error: "query is required" };
		const topK =
			typeof args.topK === "number" && args.topK > 0
				? Math.min(args.topK, 10)
				: 5;
		return searchWikiHybrid(query, ctx, topK);
	},
};

/**
 * search_wiki のコア実装。agent の強制初回検索 (hard-gate) からも再利用する。
 * HyDE → embed → (vector + keyword) → RRF → rerank → topK。
 * collectedSources に副作用で push する。
 */
export async function searchWikiHybrid(
	query: string,
	ctx: AgentToolContext,
	topK = 5,
): Promise<{
	count: number;
	results: Array<{
		title: string;
		section?: string;
		url: string;
		text: string;
	}>;
}> {
	// 否定句を物理的にクエリから除去: embedding モデルは「X を使わない」と
	// 「X を使う」を近い座標に写すので、除去しないと逆方向の retrieval が走る。
	const parsed = parseExcludes(query);
	const positiveQuery = parsed.positiveQuery;
	if (parsed.excludes.length > 0) {
		console.log(
			`[search_wiki] excludes=[${parsed.excludes.join(", ")}] positive="${positiveQuery}"`,
		);
	}

	const hypothetical = await generateHypotheticalAnswer(
		positiveQuery,
		ctx.language,
	);
	const embedInput = hypothetical ? `${positiveQuery}\n${hypothetical}` : positiveQuery;
	const queryEmbedding = await embed(embedInput, "query");

	const keywordTerms = collectKeywords(positiveQuery).filter(
		(t) => !parsed.excludes.some((ex) => t.includes(ex) || ex.includes(t)),
	);

	const [vectorResults, keywordResults] = await Promise.all([
		search(queryEmbedding, {
			game: ctx.game,
			patchVersion: ctx.patchVersion,
			limit: PER_QUERY_CANDIDATE_POOL,
		}),
		keywordSearch(keywordTerms, {
			game: ctx.game,
			patchVersion: ctx.patchVersion,
			limit: PER_QUERY_CANDIDATE_POOL,
		}),
	]);

	const fused = rrfFuse(
		vectorResults,
		keywordResults,
		RRF_K,
		PER_QUERY_CANDIDATE_POOL,
	);
	const reranked = await rerank(
		positiveQuery,
		fused,
		RERANK_KEEP_PER_QUERY,
		ctx.language,
	);
	const excludeFiltered = parsed.excludes.length > 0
		? applyExcludePenalty(reranked, parsed.excludes)
		: reranked;
	const entityBoosted = applyEntityPhraseBoost(excludeFiltered, positiveQuery);
	const top = entityBoosted.slice(0, Math.min(topK, 10));

	for (const r of top) ctx.collectedSources.push(r);

	return {
		count: top.length,
		results: top.map((r) => ({
			title: r.metadata.pageTitle,
			section: r.metadata.section,
			url: r.metadata.pageUrl,
			text: normalizeChunkText(r.text).slice(0, 800),
		})),
	};
}

/**
 * 除外語が本文/タイトル/セクション見出しに濃く含まれるチャンクを減点し、
 * ソートし直す。完全に弾くと「X を使わないおすすめ」で X の記事しか残らない
 * パスで全滅するので、soft penalty にとどめる。
 */
function applyExcludePenalty(
	results: SearchResult[],
	excludes: string[],
): SearchResult[] {
	const PENALTY_PER_TERM = 0.25;
	return results
		.map((r) => {
			const hay = `${r.metadata.pageTitle} ${r.metadata.section ?? ""} ${r.text}`;
			let penalty = 0;
			for (const ex of excludes) {
				if (!ex) continue;
				if (hay.includes(ex)) penalty += PENALTY_PER_TERM;
			}
			return { ...r, score: r.score - penalty };
		})
		.sort((a, b) => b.score - a.score);
}

/**
 * クエリに含まれる「エンティティ候補 phrase」(2 文字以上の漢字/カタカナ連続、
 * または「X の Y」のような の 接続 phrase) が pageTitle に含まれるかを照合し、
 * 一致するチャンクにブースト、**長い phrase がクエリにあるのに title に含まれない**
 * チャンクにペナルティを与える。
 *
 * 狙い: 「竜のツリーガードの弱点」というクエリに対して pageTitle「ツリーガード」
 * (竜無し) のチャンクが混じり、LLM が別種ボスのデータを引用するのを防ぐ。
 * 長い phrase (竜のツリーガード) を含む pageTitle を優先する。
 *
 * 一般語 (弱点/お勧め/武器/ステ補正/属性 等) は entity 判定から除く。
 */
const GENERIC_TERMS = new Set([
	"弱点",
	"属性",
	"武器",
	"お勧め",
	"おすすめ",
	"ステータス",
	"ステ補正",
	"攻略",
	"戦略",
	"耐性",
	"強さ",
	"情報",
	"スキル",
	"戦技",
	"遺物",
	"ビルド",
]);

function extractEntityPhrases(query: string): string[] {
	// 「X の Y の Z」のような phrase を一体で取る。"の" 以外の助詞では切る。
	const re = /[\p{Script=Han}\p{Script=Katakana}ー々]+(?:の[\p{Script=Han}\p{Script=Katakana}ー々]+)*/gu;
	const phrases: string[] = [];
	for (const m of query.matchAll(re)) {
		const raw = m[0];
		// 「X の Y」を分解して最後の一般語を剥がす (例: "竜のツリーガードの弱点" → "竜のツリーガード")
		const parts = raw.split("の");
		while (parts.length > 1 && GENERIC_TERMS.has(parts[parts.length - 1])) {
			parts.pop();
		}
		const cleaned = parts.join("の");
		if (cleaned.length >= 2 && !GENERIC_TERMS.has(cleaned)) {
			phrases.push(cleaned);
		}
	}
	// 長さで降順、重複除去
	return [...new Set(phrases)].sort((a, b) => b.length - a.length);
}

function applyEntityPhraseBoost(
	results: SearchResult[],
	query: string,
): SearchResult[] {
	const phrases = extractEntityPhrases(query);
	if (phrases.length === 0) return results;

	// クエリの中で「最長のエンティティ phrase」を main entity とみなす。
	// それ以外のもっと短い phrase は、main の subset 関係にあるので照合に使わない
	// (例: main="竜のツリーガード" なら "ツリーガード" 単独は照合不要)。
	const mainPhrase = phrases[0];
	if (mainPhrase.length < 3) return results; // 短すぎる phrase は信頼度が低い
	// main が「X のY」なら、その prefix (例: "竜の") も必須語として確保する。
	// title に mainPhrase がそのまま入っていなくても prefix が欠落していると penalty。
	const prefixTokens = mainPhrase.split("の").slice(0, -1);

	const BOOST = 0.15;
	const PENALTY = 0.25;
	return results
		.map((r) => {
			const title = r.metadata.pageTitle || "";
			let delta = 0;
			if (title.includes(mainPhrase)) {
				delta += BOOST;
			} else {
				// main phrase が title に完全一致しない場合、
				// prefix (例: "竜の") が title に無ければ「別種」の可能性が高い。
				const missingPrefix = prefixTokens.some((p) => p && !title.includes(p));
				if (missingPrefix) delta -= PENALTY;
			}
			return { ...r, score: r.score + delta };
		})
		.sort((a, b) => b.score - a.score);
}

export async function dispatchTool(
	name: string,
	args: Record<string, unknown>,
	ctx: AgentToolContext,
): Promise<unknown> {
	const handler = HANDLERS[name];
	if (!handler) return { error: `unknown tool: ${name}` };
	try {
		return await handler(args, ctx);
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		return { error: `tool ${name} failed: ${message}` };
	}
}

function weaponToJson(w: Weapon): Record<string, unknown> {
	return {
		name: w.name,
		type: w.type ?? null,
		scaling: w.scaling,
		requiresIncantation: w.requiresIncantation,
		requiresSorcery: w.requiresSorcery,
		source: { url: w.sourceUrl, label: w.sourceLabel },
	};
}

function normalizeCategoryList(value: unknown): string[] | undefined {
	if (!Array.isArray(value)) return undefined;
	const out: string[] = [];
	for (const item of value) {
		if (typeof item !== "string" || !item.trim()) continue;
		out.push(matchCategory(item) ?? item);
	}
	return out.length > 0 ? out : undefined;
}

function normalizeStatList(value: unknown): StatKey[] | undefined {
	if (!Array.isArray(value)) return undefined;
	const out: StatKey[] = [];
	for (const item of value) {
		if (typeof item !== "string") continue;
		const lower = item.toLowerCase() as StatKey;
		if (VALID_STATS.includes(lower)) out.push(lower);
	}
	return out.length > 0 ? out : undefined;
}

function isGrade(v: unknown): v is "S" | "A" | "B" | "C" | "D" | "E" {
	return (
		typeof v === "string" && ["S", "A", "B", "C", "D", "E"].includes(v)
	);
}

function collectKeywords(question: string): string[] {
	const known = extractKnownTerms(question);
	const aliases = expandQueryAliases(question);
	return [...new Set([...known, ...aliases])];
}

function rrfFuse(
	vectorResults: SearchResult[],
	keywordResults: SearchResult[],
	k: number,
	topN: number,
): SearchResult[] {
	const merged = new Map<string, { result: SearchResult; score: number }>();

	const addRanked = (results: SearchResult[]) => {
		results.forEach((r, idx) => {
			const key = `${r.metadata.pageUrl}::${r.metadata.section ?? ""}::${r.text.slice(0, 80)}`;
			const contrib = 1 / (k + idx + 1);
			const existing = merged.get(key);
			if (existing) {
				existing.score += contrib;
			} else {
				merged.set(key, { result: r, score: contrib });
			}
		});
	};

	addRanked(vectorResults);
	addRanked(keywordResults);

	return [...merged.values()]
		.sort((a, b) => b.score - a.score)
		.slice(0, topN)
		.map(({ result, score }) => ({ ...result, score }));
}
