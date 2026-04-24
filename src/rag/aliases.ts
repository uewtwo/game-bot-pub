/**
 * 日本語ソース (Kamikouryaku) と英語ソース (Fextralife) を横断検索するための
 * 用語エイリアス辞書。クエリに含まれる語に対して検索キーワードを拡張するために使う。
 *
 * 双方向対応: getAliases() はキー側からも値側からも該当エントリを返す。
 */

const ALIAS_GROUPS: ReadonlyArray<readonly string[]> = [
	// Nightreign キャラクター (夜渡り / Nightfarer)
	["夜渡り", "Nightfarer"],
	["追跡者", "Wylder"],
	["守護者", "Guardian"],
	["鉄の眼", "鉄の目", "Ironeye"],
	["復讐者", "Revenant"],
	["執行者", "Executor"],
	["隠者", "Recluse"],
	["無頼漢", "無頼", "Raider"],
	["無垢", "無垢なる乙女", "Duchess"],

	// 戦闘・属性
	["祈祷", "祈祷術", "Incantation", "Incantations"],
	["魔術", "Sorcery", "Sorceries"],
	["遺灰", "戦灰", "Ashes of War"],
	["武器", "Weapon", "Weapons"],
	["盾", "Shield", "Shields"],
	["盾突き", "Shield Bash"],
	["攻撃力", "Attack Power", "AP"],
	["攻撃属性", "Damage Type"],
	["物理", "Physical"],
	["魔力", "Magic", "Magic Damage"],
	["炎", "Fire", "Fire Damage"],
	["雷", "Lightning", "Lightning Damage"],
	["聖", "Holy", "Holy Damage"],

	// ステータス補正
	["ステータス補正", "能力補正", "Scaling", "Attribute Scaling", "Stat Scaling"],
	["筋力", "Strength", "Str"],
	["技量", "Dexterity", "Dex"],
	["知力", "Intelligence", "Int"],
	["信仰", "Faith", "Fai"],
	["神秘", "Arcane", "Arc"],

	// ビルド/ゲーム用語
	["ビルド", "Build", "Builds"],
	["序盤", "Early Game", "Early"],
	["攻略", "Guide", "Walkthrough"],
	["スキル", "Skill", "Skills", "Ability"],
	["ボス", "Boss", "Bosses"],
	["雑魚", "Mob", "Mobs", "Enemy"],
	["夜の王", "Nightlord"],

	// ボス・フィールド敵の略称/俗称 (プレイヤー間で定着したニックネーム)。
	// 元名が漢字列だと embedding が略称とほぼ一致しないので、キーワード拡張で
	// 正式名をクエリに載せる必要がある。欠けると kamikouryaku の該当ページが
	// retrieval で拾えず、類似文字列の別ボス (黒ガゴ→カリゴ 等) に流れる。
	["黒ガゴ", "黒き剣の眷属", "Black Blade Kindred"],
	["黒き剣", "黒き剣の眷属"],
	["グラディウス", "夜の獣", "Gladius"],
	["グノスター", "夜の識", "Gnoster"],
	["カリゴ", "夜の霞", "Caligo"],
	["マリス", "深海の夜", "Maris"],
	["フルゴール", "夜光の騎士", "Fulghor"],
	["リブラ", "夜の魔", "Libra"],
	["アデル", "Adel"],
	["エデレ", "Heolstor", "Night Aspect"],
	// アナウンス頻度の高いフィールドボス略称
	["死儀礼", "死儀礼の鳥", "Death Rite Bird"],
	["死鳥", "死儀礼の鳥"],

	// 似た名前の別種ボスを一体の phrase として扱うための保険。
	// (embedding 検索そのものは区別できているが、aliases で長い名称を保護することで
	// keyword 検索も長い方の名称を優先しやすくなる。)
	["竜のツリーガード", "Draconic Tree Sentinel"],
	["英雄のガーゴイル", "Valiant Gargoyle"],
];

const ALIAS_MAP: Map<string, string[]> = (() => {
	const map = new Map<string, string[]>();
	for (const group of ALIAS_GROUPS) {
		for (const term of group) {
			const others = group.filter((t) => t !== term);
			const existing = map.get(term);
			if (existing) {
				existing.push(...others);
			} else {
				map.set(term, [...others]);
			}
		}
	}
	return map;
})();

/**
 * 与えられた用語の同義語/翻訳エイリアスを返す。
 * 該当しなければ空配列。
 */
export function getAliases(term: string): string[] {
	return ALIAS_MAP.get(term) ?? [];
}

/**
 * クエリ文字列中に出現する既知用語をすべて検出し、対応するエイリアスを返す。
 * 文字列マッチ (含有判定) で動く。日本語の助詞/語尾を回避するために
 * 「最長一致 + 部分一致」でヒットを取る。
 */
export function expandQueryAliases(query: string): string[] {
	const found = new Set<string>();
	for (const term of ALIAS_MAP.keys()) {
		if (query.includes(term)) {
			for (const alias of ALIAS_MAP.get(term)!) {
				found.add(alias);
			}
		}
	}
	return [...found];
}

/**
 * クエリと、そこから抽出した既知のキーワード (=辞書ヒット語) を返す。
 * BM25 風キーワード検索の入力に使う。
 */
export function extractKnownTerms(query: string): string[] {
	const found = new Set<string>();
	for (const term of ALIAS_MAP.keys()) {
		if (query.includes(term)) {
			found.add(term);
		}
	}
	return [...found];
}
