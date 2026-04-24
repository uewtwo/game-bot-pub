/**
 * 自由文クエリから否定句を抽出し、positiveQuery (embedding / BM25 にそのまま渡せる形)
 * と excludes (後段フィルタ / rerank 減点用) に分離する。
 *
 * 狙い: embedding モデルは "X を使わない" と "X を使う" をほぼ同じベクトルに写すため、
 * 否定表現を物理的にクエリから削除しないと retrieval が逆方向に振られる。
 * (例: 「弓を使わない鉄の目」→ "弓" が強く効いて弓の記事が top に来てしまう)
 */

export interface ParsedQuery {
	positiveQuery: string;
	excludes: string[];
}

// 「X(を|は)? (使わない|除外|抜き|無し|なし|以外|じゃない|ではない|使用しない|避ける|頼らない|持たない|持ちたくない)」
// X は漢字/カタカナ/英字/数字/長音。意図的にひらがなを外している:
// ひらがなを許すと「お勧めの祈祷」のような連接が 1 語として拾われ、
// "お勧めの祈祷" を excludes に入れてしまう。除外対象となる実用語 (武器名/ステ名/
// カテゴリ名) はほぼ全て Han + Katakana なのでこれで十分。
const NOUN_CLASS = "[\\p{Script=Han}\\p{Script=Katakana}A-Za-z0-9ー々]";
const JA_PATTERNS: RegExp[] = [
	new RegExp(
		`(${NOUN_CLASS}{1,20})(?:を|は)?(?:使わない|使用しない|使いたくない|用いない)`,
		"gu",
	),
	new RegExp(
		`(${NOUN_CLASS}{1,20})(?:に)?(?:頼らない|頼りたくない)`,
		"gu",
	),
	new RegExp(
		`(${NOUN_CLASS}{1,20})(?:を|は)?(?:避ける|避けたい|抜き|無し|なし|不要|いらない|要らない)`,
		"gu",
	),
	new RegExp(
		`(${NOUN_CLASS}{1,20})(?:以外|じゃない|ではない|でない)`,
		"gu",
	),
];

// "without X", "no X", "except X", "not using X"
const EN_PATTERNS: RegExp[] = [
	/\b(?:without|no|except|excluding|not\s+using|don't\s+use)\s+([A-Za-z][A-Za-z0-9\-_ ]{0,20})/gi,
];

// 除外から弾く「保護語」: カテゴリ判定や stat 指定で意味を持つ語を
// excludes に入れると positiveQuery から削り過ぎるので、excludes は記録しつつ
// positiveQuery からは削らない、という方針にしてもよいが、
// まずは単純に「削って問題なさそうな語」だけを除外対象にする。
// 逆に、意味のある名詞 (武器名/カテゴリ名) は削った方が embedding が正しく振れる。

export function parseExcludes(query: string): ParsedQuery {
	const excludes = new Set<string>();
	let working = query;

	const consume = (patterns: RegExp[]) => {
		for (const pattern of patterns) {
			pattern.lastIndex = 0;
			const replacements: Array<{ start: number; end: number }> = [];
			for (const match of query.matchAll(pattern)) {
				const term = (match[1] ?? "").trim();
				if (term && term.length >= 1) {
					excludes.add(term);
					if (match.index !== undefined) {
						replacements.push({
							start: match.index,
							end: match.index + match[0].length,
						});
					}
				}
			}
			// 後ろから削る (index がずれないよう)
			for (const r of replacements.sort((a, b) => b.start - a.start)) {
				working = working.slice(0, r.start) + " " + working.slice(r.end);
			}
		}
	};

	consume(JA_PATTERNS);
	consume(EN_PATTERNS);

	const positiveQuery = working.replace(/\s+/g, " ").trim();
	return {
		positiveQuery: positiveQuery || query,
		excludes: [...excludes],
	};
}
