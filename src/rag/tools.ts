import { loadSnapshot } from "../domain/nightreign/store.js";
import {
	type CharacterStats,
	type ScalingGrade,
	STAT_KEYS,
	type StatKey,
	type Weapon,
} from "../domain/nightreign/types.js";
import type { StructuredFact } from "./generator.js";

/**
 * Nightreign の構造化データに対する「ツール」セット。
 * LLM に直接 function calling させるのではなく、router で事前呼び出しし、
 * その結果を generator の structured 欄に流し込む方針。
 */

const GRADE_RANK: Record<ScalingGrade, number> = {
	S: 6,
	A: 5,
	B: 4,
	C: 3,
	D: 2,
	E: 1,
	"-": 0,
};

const STAT_LABEL_JA: Record<StatKey, string> = {
	str: "筋力",
	dex: "技量",
	int: "知力",
	fai: "信仰",
	arc: "神秘",
};

/** キャラ名 (日本語 or エイリアス) から補正テーブルを取得。 */
export async function getCharacterStats(
	name: string,
): Promise<CharacterStats | null> {
	const snapshot = await loadSnapshot();
	const needle = name.toLowerCase();
	for (const c of snapshot.characters) {
		if (c.name === name) return c;
		if (c.name.toLowerCase() === needle) return c;
		if (c.aliases.some((a) => a.toLowerCase() === needle)) return c;
	}
	return null;
}

export interface FindWeaponsOptions {
	/** 祈祷発動装備 (聖印など) を除外 */
	excludeIncantation?: boolean;
	/** 魔術発動装備 (杖など) を除外 */
	excludeSorcery?: boolean;
	/** ソート対象ステータス。配列指定時は各武器の「最良ランク」でソート */
	sortByScaling?: StatKey | StatKey[];
	/** 補正 C 以上など最低ランクフィルタ (sortByScaling 側の最良ランクに対して適用) */
	minGrade?: ScalingGrade;
	/** 上位 N 件を返す (デフォルト: 10) */
	topN?: number;
	/** 武器カテゴリ include フィルタ (指定があればこれ以外を除外、OR 判定) */
	typeIncludes?: string[];
	/** 武器カテゴリ exclude フィルタ (該当するものを除外) */
	typeExcludes?: string[];
}

export async function findWeapons(
	options: FindWeaponsOptions = {},
): Promise<Weapon[]> {
	const {
		excludeIncantation,
		excludeSorcery,
		sortByScaling,
		minGrade,
		topN = 10,
		typeIncludes,
		typeExcludes,
	} = options;

	const snapshot = await loadSnapshot();
	let weapons = snapshot.weapons.slice();

	if (excludeIncantation) {
		weapons = weapons.filter((w) => !w.requiresIncantation);
	}
	if (excludeSorcery) {
		weapons = weapons.filter((w) => !w.requiresSorcery);
	}
	if (typeIncludes && typeIncludes.length > 0) {
		const set = new Set(typeIncludes);
		weapons = weapons.filter((w) => (w.type ? set.has(w.type) : false));
	}
	if (typeExcludes && typeExcludes.length > 0) {
		const set = new Set(typeExcludes);
		weapons = weapons.filter((w) => (w.type ? !set.has(w.type) : true));
	}

	const sortStats = normalizeSortStats(sortByScaling);

	if (sortStats.length > 0 && minGrade) {
		const threshold = GRADE_RANK[minGrade];
		weapons = weapons.filter((w) => bestGradeRank(w, sortStats) >= threshold);
	}

	if (sortStats.length > 0) {
		weapons.sort(
			(a, b) => bestGradeRank(b, sortStats) - bestGradeRank(a, sortStats),
		);
	}

	return weapons.slice(0, topN);
}

function normalizeSortStats(
	sortByScaling: StatKey | StatKey[] | undefined,
): StatKey[] {
	if (!sortByScaling) return [];
	return Array.isArray(sortByScaling) ? sortByScaling : [sortByScaling];
}

function bestGradeRank(weapon: Weapon, stats: StatKey[]): number {
	let best = 0;
	for (const k of stats) {
		const rank = GRADE_RANK[weapon.scaling[k]];
		if (rank > best) best = rank;
	}
	return best;
}

/**
 * カテゴリ名 (例: "大槍") に完全一致する武器を全件返す。
 * matchCategory を通して weapon.type 側の揺れを正規化するのは呼び出し側 (dispatcher) の責務。
 */
export async function listWeaponsByCategory(
	category: string,
): Promise<Weapon[]> {
	const snapshot = await loadSnapshot();
	return snapshot.weapons.filter((w) => w.type === category);
}

/**
 * 武器名 (日本語 / 英名含む) で 1 件検索。完全一致を優先し、無ければ部分一致にフォールバック。
 */
export async function getWeapon(name: string): Promise<Weapon | null> {
	const snapshot = await loadSnapshot();
	const needle = name.trim().toLowerCase();
	if (!needle) return null;

	for (const w of snapshot.weapons) {
		if (w.name === name) return w;
	}
	for (const w of snapshot.weapons) {
		if (w.name.toLowerCase() === needle) return w;
	}
	for (const w of snapshot.weapons) {
		if (w.name.toLowerCase().includes(needle)) return w;
	}
	return null;
}

/**
 * 補正ランクが最も高いステータスを返す。同ランクが複数あるときは全て返す。
 */
export function topStatsOf(stats: CharacterStats): StatKey[] {
	let max = -1;
	for (const k of STAT_KEYS) {
		const rank = GRADE_RANK[stats.scaling[k]];
		if (rank > max) max = rank;
	}
	return STAT_KEYS.filter((k) => GRADE_RANK[stats.scaling[k]] === max);
}

/**
 * 補正ランク順の全ステータスをグループ化して返す (同ランクは同じグループ)。
 * 祈祷/魔術除外で最上位が使えないときに次点へフォールバックする用途。
 */
export function rankedStatGroups(stats: CharacterStats): StatKey[][] {
	const byRank = new Map<number, StatKey[]>();
	for (const k of STAT_KEYS) {
		const rank = GRADE_RANK[stats.scaling[k]];
		if (rank <= 0) continue;
		const bucket = byRank.get(rank);
		if (bucket) bucket.push(k);
		else byRank.set(rank, [k]);
	}
	return [...byRank.entries()]
		.sort(([a], [b]) => b - a)
		.map(([, keys]) => keys);
}

/**
 * キャラ情報を StructuredFact 形式に整形 (generator のプロンプトに貼れる)。
 */
export function formatCharacterFact(stats: CharacterStats): StructuredFact {
	const lines = STAT_KEYS.map(
		(k) => `- ${STAT_LABEL_JA[k]}: ${stats.scaling[k]}`,
	);
	return {
		heading: `${stats.name} のステータス補正`,
		body: lines.join("\n"),
		sourceUrl: stats.sourceUrl,
		sourceLabel: stats.sourceLabel,
	};
}

export function formatWeaponsFact(
	weapons: Weapon[],
	context: {
		sortBy?: StatKey | StatKey[];
		excludeIncantation?: boolean;
		excludeSorcery?: boolean;
	},
): StructuredFact {
	if (weapons.length === 0) {
		return {
			heading: "武器候補",
			body: "条件に一致する武器が構造化データ内に見つかりませんでした。",
		};
	}

	const sortStats = Array.isArray(context.sortBy)
		? context.sortBy
		: context.sortBy
			? [context.sortBy]
			: [];
	const sortLabel =
		sortStats.length > 0
			? `${sortStats.map((k) => STAT_LABEL_JA[k]).join("/")}補正で上位`
			: null;
	const title = [
		"武器候補",
		sortLabel,
		context.excludeIncantation ? "祈祷装備を除外" : null,
		context.excludeSorcery ? "魔術装備を除外" : null,
	]
		.filter(Boolean)
		.join(" / ");

	const preamble =
		sortStats.length > 1
			? `ソート基準: ${sortStats.map((k) => STAT_LABEL_JA[k]).join("/")} の中で最も高い補正ランクを採用 (どれか 1 つが高ければ採用)。\n\n`
			: "";

	const rows = weapons.map((w) => {
		const scale = STAT_KEYS.map(
			(k) => `${STAT_LABEL_JA[k]}:${w.scaling[k]}`,
		).join(" ");
		const typeLabel = w.type ? `[${w.type}] ` : "";
		return `- ${typeLabel}${w.name} — ${scale}`;
	});

	const sources = [
		...new Set(weapons.map((w) => `${w.sourceLabel}: ${w.sourceUrl}`)),
	].join("\n");

	return {
		heading: title,
		body: `${preamble}${rows.join("\n")}\n\n出典:\n${sources}`,
	};
}
