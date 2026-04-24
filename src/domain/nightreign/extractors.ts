import type { ScrapedPage, ScrapedTable } from "../../scraper/types.js";
import {
	type CharacterStats,
	type ScalingGrade,
	type StatKey,
	type StatScaling,
	type Weapon,
} from "./types.js";
import { matchCategory } from "./weaponTaxonomy.js";

/**
 * ScrapedPage 群から Nightreign の構造化データを抽出する。
 *
 * - キャラクター補正テーブル: 既知キャラ名と一致するページから抽出
 * - 武器: 武器一覧ページ (columns ≒ 攻撃力/補正) とページ単独の武器ページを両対応
 *
 * 実 Wiki の構造は流動的なので、抽出は「ベストエフォート」。確信度が低い行はスキップする。
 */

const KNOWN_CHARACTERS: ReadonlyArray<{
	name: string;
	aliases: string[];
	matchers: string[];
}> = [
	{ name: "追跡者", aliases: ["Wylder"], matchers: ["追跡者", "Wylder"] },
	{ name: "守護者", aliases: ["Guardian"], matchers: ["守護者", "Guardian"] },
	{
		name: "鉄の眼",
		aliases: ["鉄の目", "Ironeye"],
		matchers: ["鉄の眼", "鉄の目", "Ironeye"],
	},
	{ name: "復讐者", aliases: ["Revenant"], matchers: ["復讐者", "Revenant"] },
	{ name: "執行者", aliases: ["Executor"], matchers: ["執行者", "Executor"] },
	{ name: "隠者", aliases: ["Recluse"], matchers: ["隠者", "Recluse"] },
	{
		name: "無頼漢",
		aliases: ["無頼", "Raider"],
		matchers: ["無頼漢", "無頼", "Raider"],
	},
	{
		name: "無垢なる乙女",
		aliases: ["無垢", "Duchess"],
		matchers: ["無垢", "Duchess"],
	},
];

const STAT_NAME_TO_KEY: Record<string, StatKey> = {
	筋力: "str",
	筋: "str",
	strength: "str",
	str: "str",
	技量: "dex",
	技: "dex",
	dexterity: "dex",
	dex: "dex",
	知力: "int",
	魔力: "int",
	知: "int",
	intelligence: "int",
	int: "int",
	信仰: "fai",
	信: "fai",
	faith: "fai",
	fai: "fai",
	神秘: "arc",
	神: "arc",
	arcane: "arc",
	arc: "arc",
};

const GRADE_PATTERN = /^(S\+?|A|B|C|D|E|–|-|—|—|ー|N\/A|none)$/i;

export function extractCharacters(pages: ScrapedPage[]): CharacterStats[] {
	const results: CharacterStats[] = [];
	const seen = new Set<string>();

	for (const page of pages) {
		const match = matchCharacter(page.title);
		if (!match) continue;
		if (seen.has(match.name)) continue;

		const scaling = findScalingInTables(page.tables);
		if (!scaling) continue;

		seen.add(match.name);
		results.push({
			name: match.name,
			aliases: match.aliases,
			scaling,
			sourceUrl: page.url,
			sourceLabel: `${page.source} / ${page.title}`,
		});
	}

	return results;
}

export function extractWeapons(pages: ScrapedPage[]): Weapon[] {
	const results: Weapon[] = [];
	const seen = new Set<string>();

	for (const page of pages) {
		for (const table of page.tables) {
			const weapons = tryExtractWeaponListTable(page, table);
			for (const w of weapons) {
				const key = `${w.name}@${w.sourceUrl}`;
				if (seen.has(key)) continue;
				seen.add(key);
				results.push(w);
			}
		}

		// 単独武器ページ: タイトル=武器名、縦型テーブルから補正抽出。
		// キャラクターページと誤認しないよう、title がキャラ名に一致する場合はスキップ。
		if (matchCharacter(page.title)) continue;
		const singleScaling = findScalingInTables(page.tables);
		if (singleScaling && looksLikeWeaponPage(page)) {
			const key = `${page.title}@${page.url}`;
			if (!seen.has(key)) {
				seen.add(key);
				results.push({
					name: page.title,
					type: inferWeaponType(page),
					scaling: singleScaling,
					requiresIncantation: detectIncantationRequirement(page),
					requiresSorcery: detectSorceryRequirement(page),
					sourceUrl: page.url,
					sourceLabel: `${page.source} / ${page.title}`,
				});
			}
		}
	}

	// type が付いた weapon から name→type マップを作り、
	// 同名で type 未設定のものに転写する (kamikouryaku の「全武器一覧表」由来で
	// category context が無いエントリを fextralife 由来の分類で救済するための fallback)。
	fillMissingTypesByName(results);

	// type 判定済みの杖/聖印は sorcery/incantation フラグを強制。名前ベースの正規表現では
	// "Regal Scepter" のような個別武器名を拾えないので、カテゴリを最終的な真実として使う。
	for (const w of results) {
		if (w.type === "杖") w.requiresSorcery = true;
		if (w.type === "聖印") w.requiresIncantation = true;
	}

	return results;
}

function fillMissingTypesByName(weapons: Weapon[]): void {
	const nameToType = new Map<string, string>();
	for (const w of weapons) {
		if (!w.type) continue;
		const key = normalizeWeaponName(w.name);
		if (!nameToType.has(key)) nameToType.set(key, w.type);
	}
	for (const w of weapons) {
		if (w.type) continue;
		const key = normalizeWeaponName(w.name);
		const t = nameToType.get(key);
		if (t) w.type = t;
	}
}

function normalizeWeaponName(name: string): string {
	return name.trim().toLowerCase().replace(/\s+/g, "");
}

/* --- private helpers --- */

function matchCharacter(
	title: string,
): { name: string; aliases: string[] } | null {
	const normalized = title.toLowerCase();
	for (const c of KNOWN_CHARACTERS) {
		for (const m of c.matchers) {
			if (title.includes(m) || normalized.includes(m.toLowerCase())) {
				return { name: c.name, aliases: c.aliases };
			}
		}
	}
	return null;
}

function findScalingInTables(tables: ScrapedTable[]): StatScaling | null {
	for (const table of tables) {
		const horizontal = extractScalingHorizontal(table);
		if (horizontal) return horizontal;

		const vertical = extractScalingVertical(table);
		if (vertical) return vertical;
	}
	return null;
}

/**
 * 横型: ヘッダに筋力/技量/知力/信仰/神秘がある行形式。
 * 最初のデータ行を補正値として採用。
 */
function extractScalingHorizontal(table: ScrapedTable): StatScaling | null {
	if (table.headers.length < 3 || table.rows.length === 0) return null;

	const indices: Partial<Record<StatKey, number>> = {};
	table.headers.forEach((h, i) => {
		const key = STAT_NAME_TO_KEY[normalizeKey(h)];
		if (key) indices[key] = i;
	});

	const hits = Object.keys(indices).length;
	if (hits < 3) return null;

	for (const row of table.rows) {
		const maybe = buildScalingFromRow(row, indices);
		if (maybe) return maybe;
	}
	return null;
}

/**
 * 縦型: 1列目がステータス名、2列目がランク。
 */
function extractScalingVertical(table: ScrapedTable): StatScaling | null {
	if (table.rows.length < 3) return null;

	const pairs: Partial<Record<StatKey, ScalingGrade>> = {};
	for (const row of table.rows) {
		if (row.length < 2) continue;
		const key = STAT_NAME_TO_KEY[normalizeKey(row[0])];
		if (!key) continue;
		const grade = parseGrade(row[1]);
		if (!grade) continue;
		pairs[key] = grade;
	}

	if (Object.keys(pairs).length < 3) return null;
	return toScaling(pairs);
}

function buildScalingFromRow(
	row: string[],
	indices: Partial<Record<StatKey, number>>,
): StatScaling | null {
	const pairs: Partial<Record<StatKey, ScalingGrade>> = {};
	for (const [key, idx] of Object.entries(indices) as [StatKey, number][]) {
		const cell = row[idx];
		if (!cell) continue;
		const grade = parseGrade(cell);
		if (!grade) continue;
		pairs[key] = grade;
	}
	if (Object.keys(pairs).length < 3) return null;
	return toScaling(pairs);
}

function toScaling(pairs: Partial<Record<StatKey, ScalingGrade>>): StatScaling {
	return {
		str: pairs.str ?? "-",
		dex: pairs.dex ?? "-",
		int: pairs.int ?? "-",
		fai: pairs.fai ?? "-",
		arc: pairs.arc ?? "-",
	};
}

function normalizeKey(s: string): string {
	return s.trim().toLowerCase().replace(/\s+/g, "");
}

function parseGrade(cell: string): ScalingGrade | null {
	const t = cell.trim();
	if (!t) return null;
	const m = t.match(GRADE_PATTERN);
	if (!m) return null;
	const upper = t.toUpperCase();
	if (["–", "-", "—", "ー", "N/A", "NONE"].includes(upper)) return "-";
	if (upper === "S+" || upper === "S") return "S";
	if (["A", "B", "C", "D", "E"].includes(upper)) return upper as ScalingGrade;
	return null;
}

/* --- weapon helpers --- */

const WEAPON_LIST_HEADERS = ["名称", "武器", "name", "weapon"];
const TYPE_COLUMN_HEADERS = ["武器種", "種別", "カテゴリ", "type", "category"];

function tryExtractWeaponListTable(
	page: ScrapedPage,
	table: ScrapedTable,
): Weapon[] {
	if (table.headers.length < 4) return [];

	const lowerHeaders = table.headers.map((h) => normalizeKey(h));
	const nameIdx = lowerHeaders.findIndex((h) =>
		WEAPON_LIST_HEADERS.some((k) => h.includes(k)),
	);
	if (nameIdx < 0) return [];

	// 同じ行に「武器種」列があれば per-row で type を拾う
	// (全武器一覧表のような混合テーブルで section 見出しが汎用語だけの場合でも機能する)
	const typeColIdx = lowerHeaders.findIndex((h) =>
		TYPE_COLUMN_HEADERS.some((k) => h.includes(k)),
	);

	const statIdx: Partial<Record<StatKey, number>> = {};
	lowerHeaders.forEach((h, i) => {
		const key = STAT_NAME_TO_KEY[h];
		if (key) statIdx[key] = i;
	});
	if (Object.keys(statIdx).length < 3) return [];

	const headingType = inferWeaponTypeFromHeading(table.sectionHeading);

	const results: Weapon[] = [];
	for (const row of table.rows) {
		const name = row[nameIdx]?.trim();
		if (!name) continue;
		const scaling = buildScalingFromRow(row, statIdx);
		if (!scaling) continue;
		const rowType =
			typeColIdx >= 0
				? matchCategory(row[typeColIdx]?.trim()) ?? undefined
				: undefined;
		results.push({
			name,
			type: rowType ?? headingType,
			scaling,
			requiresIncantation: /聖印|talisman|seal/i.test(name),
			requiresSorcery: /杖|staff|catalyst/i.test(name),
			sourceUrl: page.url,
			sourceLabel: `${page.source} / ${page.title}`,
		});
	}
	return results;
}

function looksLikeWeaponPage(page: ScrapedPage): boolean {
	// title / url / セクション見出しのどこかに 33 カテゴリのいずれかの表記が入っていれば
	// 武器ページとみなす。汎用語 "weapon" / "武器" 単独ではヒットしない (matchCategory 側で具体名のみ定義)。
	const hay = `${page.title} ${page.url} ${page.sections.map((s) => s.heading).join(" ")}`;
	return matchCategory(hay) !== undefined;
}

function inferWeaponType(page: ScrapedPage): string | undefined {
	// 単独武器ページの場合、個別武器名 (例: "星砕きの大剣") からカテゴリを推定。
	// title に明示のカテゴリ語が含まれることが多いので matchCategory で拾える。
	// URL / セクション見出しも fallback として見る。
	const fromTitle = matchCategory(page.title);
	if (fromTitle) return fromTitle;
	const fromSections = matchCategory(
		page.sections.map((s) => s.heading).join(" "),
	);
	if (fromSections) return fromSections;
	return matchCategory(page.url);
}

function inferWeaponTypeFromHeading(heading?: string): string | undefined {
	return matchCategory(heading);
}

function detectIncantationRequirement(page: ScrapedPage): boolean {
	const hay = `${page.title} ${page.content.slice(0, 500)}`;
	return /聖印|seal\b|incantation/i.test(hay);
}

function detectSorceryRequirement(page: ScrapedPage): boolean {
	const hay = `${page.title} ${page.content.slice(0, 500)}`;
	return /\b(staff|catalyst)\b|杖|魔術触媒/i.test(hay);
}
