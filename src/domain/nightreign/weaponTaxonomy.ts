/**
 * Nightreign の武器カテゴリ (33 種) とエイリアス。
 * 抽出 (extractors.ts) と分類器 (classifier.ts) が共通で参照する single source of truth。
 *
 * fextralife は英語カテゴリ名で章立てされているので EN↔JA の双方向マッチが要る。
 * 「大槍」が「槍」より先に、「Curved Greatswords」が「Curved Swords」より先に
 * マッチするよう、長い表記から優先する (matchCategory 側で保証)。
 */

export type WeaponGroup = "近接" | "遠距離" | "盾" | "触媒";

export interface WeaponCategory {
	ja: string;
	en: readonly string[];
	group: WeaponGroup;
}

export const WEAPON_CATEGORIES: readonly WeaponCategory[] = [
	{ ja: "短剣", en: ["Daggers", "Dagger"], group: "近接" },
	{ ja: "直剣", en: ["Straight Swords", "Straight Sword"], group: "近接" },
	{ ja: "大剣", en: ["Greatswords", "Greatsword"], group: "近接" },
	{ ja: "特大剣", en: ["Colossal Swords", "Colossal Sword"], group: "近接" },
	{ ja: "刺剣", en: ["Thrusting Swords", "Thrusting Sword"], group: "近接" },
	{
		ja: "重刺剣",
		en: ["Heavy Thrusting Swords", "Heavy Thrusting Sword"],
		group: "近接",
	},
	{ ja: "曲剣", en: ["Curved Swords", "Curved Sword"], group: "近接" },
	{
		ja: "大曲剣",
		en: ["Curved Greatswords", "Curved Greatsword"],
		group: "近接",
	},
	{ ja: "刀", en: ["Katanas", "Katana"], group: "近接" },
	{ ja: "両刃剣", en: ["Twinblades", "Twinblade"], group: "近接" },
	{ ja: "斧", en: ["Axes", "Axe"], group: "近接" },
	{ ja: "大斧", en: ["Greataxes", "Greataxe"], group: "近接" },
	{ ja: "槌", en: ["Hammers", "Hammer"], group: "近接" },
	{ ja: "フレイル", en: ["Flails", "Flail"], group: "近接" },
	{ ja: "大槌", en: ["Great Hammers", "Great Hammer"], group: "近接" },
	{
		ja: "特大武器",
		en: ["Colossal Weapons", "Colossal Weapon"],
		group: "近接",
	},
	{ ja: "槍", en: ["Spears", "Spear"], group: "近接" },
	{ ja: "大槍", en: ["Great Spears", "Great Spear"], group: "近接" },
	{ ja: "斧槍", en: ["Halberds", "Halberd"], group: "近接" },
	{ ja: "鎌", en: ["Reapers", "Reaper"], group: "近接" },
	{ ja: "鞭", en: ["Whips", "Whip"], group: "近接" },
	{ ja: "拳", en: ["Fists", "Fist"], group: "近接" },
	{ ja: "爪", en: ["Claws", "Claw"], group: "近接" },
	{ ja: "弓", en: ["Bows", "Bow"], group: "遠距離" },
	{ ja: "大弓", en: ["Greatbows", "Greatbow"], group: "遠距離" },
	{ ja: "クロスボウ", en: ["Crossbows", "Crossbow"], group: "遠距離" },
	{ ja: "バリスタ", en: ["Ballistae", "Ballista"], group: "遠距離" },
	{ ja: "松明", en: ["Torches", "Torch"], group: "盾" },
	{ ja: "小盾", en: ["Small Shields", "Small Shield"], group: "盾" },
	{ ja: "中盾", en: ["Medium Shields", "Medium Shield"], group: "盾" },
	{ ja: "大盾", en: ["Greatshields", "Greatshield"], group: "盾" },
	{
		ja: "杖",
		en: [
			"Glintstone Staffs",
			"Glintstone Staves",
			"Glintstone Staff",
			"Staffs",
			"Staves",
			"Staff",
		],
		group: "触媒",
	},
	{ ja: "聖印", en: ["Sacred Seals", "Sacred Seal", "Seals", "Seal"], group: "触媒" },
] as const;

export const ALL_JA_CATEGORIES: readonly string[] = WEAPON_CATEGORIES.map(
	(c) => c.ja,
);

interface MatchEntry {
	pattern: string;
	ja: string;
	lang: "ja" | "en";
}

/**
 * 全表記を「長い順」に並べた一覧を一度だけ作る。
 * long-match 優先で「大槍 → 槍」「Curved Greatswords → Curved Swords」の取り違えを防ぐ。
 */
const MATCH_ENTRIES: readonly MatchEntry[] = (() => {
	const entries: MatchEntry[] = [];
	for (const c of WEAPON_CATEGORIES) {
		entries.push({ pattern: c.ja, ja: c.ja, lang: "ja" });
		for (const en of c.en) {
			entries.push({ pattern: en, ja: c.ja, lang: "en" });
		}
	}
	return entries.sort((a, b) => b.pattern.length - a.pattern.length);
})();

/**
 * 見出し文字列からカテゴリ (ja 正規化名) を推定する。
 * - EN は case-insensitive / 単語境界あり
 * - JA は includes 判定 (文内に混ざっても拾う)
 * 該当なしは undefined。
 */
export function matchCategory(heading: string | undefined): string | undefined {
	if (!heading) return undefined;
	const hay = heading;
	const hayLower = heading.toLowerCase();
	for (const e of MATCH_ENTRIES) {
		if (e.lang === "ja") {
			if (hay.includes(e.pattern)) return e.ja;
		} else {
			const p = e.pattern.toLowerCase();
			const idx = hayLower.indexOf(p);
			if (idx < 0) continue;
			const before = idx === 0 ? "" : hayLower[idx - 1];
			const after = hayLower[idx + p.length] ?? "";
			const isBoundary = (ch: string) => ch === "" || /[^a-z0-9]/.test(ch);
			if (isBoundary(before) && isBoundary(after)) return e.ja;
		}
	}
	return undefined;
}
