/**
 * kamikouryaku の弱点/状態異常表は「属性＋記号」を空白無しで連ねるため、
 * qwen2.5:7b などの中規模 LLM は記号の意味を誤読しがち
 * (例: 「炎✕」→ 「炎に弱い」と解釈して回答)。
 *
 * search_wiki が返すチャンク本文の中で、弱点属性テーブルの
 *   ◎ → (致命的弱点)
 *   ○ / ◯ → (弱点)
 *   △ → (小弱点)
 *   －/ー/- → (通常)
 *   ✕ / ╳ / × / x → (無効 ダメージが通らない)
 * を括弧付きラベルに展開することで、LLM の解釈を強制する。
 *
 * 重要: Nightreign には属性吸収の概念は無い (本編 Elden Ring とは異なる)。
 * ✕ は「高耐性/無効」であって「吸収 (敵を回復)」ではない。
 * 以前 "(無効/吸収)" と展開していたが、LLM が「吸収=吸い取られて悪い→炎が
 * 効きそう」という逆向きの連想で誤回答したため、"吸収" を除去。
 */

const SYMBOL_MAP: Record<string, string> = {
	"◎": "(致命的弱点)",
	"○": "(弱点)",
	"◯": "(弱点)",
	"△": "(小弱点)",
	"ー": "(通常)",
	"—": "(通常)",
	"−": "(通常)",
	"-": "(通常)",
	"－": "(通常)",
	"✕": "(無効 ダメージが通らない)",
	"×": "(無効 ダメージが通らない)",
	"╳": "(無効 ダメージが通らない)",
};

const SYMBOL_REGEX = /[◎○◯△ーー−\-－✕×╳]/g;

const SECTION_MARKERS = [
	"弱点属性",
	"状態異常",
	"属性耐性",
	"パリィ・背後致命・体勢崩し",
] as const;

/** 表の終わりとみなす見出し (次のトピックに移ったと判定する) */
const SECTION_END_MARKERS = [
	"目次",
	"概要",
	"攻撃パターン",
	"攻略方法",
	"コメント",
	"特徴",
] as const;

export function normalizeWeaknessSymbols(text: string): string {
	if (!text) return text;
	if (!SECTION_MARKERS.some((m) => text.includes(m))) return text;

	let out = "";
	let i = 0;
	while (i < text.length) {
		const startMarker = findNextMarker(text, i, SECTION_MARKERS);
		if (!startMarker) {
			out += text.slice(i);
			break;
		}
		out += text.slice(i, startMarker.idx);
		// ブロックの終端を探す: 次の end marker / section marker / 200 字先
		const blockStart = startMarker.idx;
		const endCandidate = findBlockEnd(text, blockStart + startMarker.len);
		const block = text.slice(blockStart, endCandidate);
		out += expandSymbols(block);
		i = endCandidate;
	}
	return out;
}

function findNextMarker(
	text: string,
	from: number,
	markers: readonly string[],
): { idx: number; len: number } | null {
	let best: { idx: number; len: number } | null = null;
	for (const m of markers) {
		const idx = text.indexOf(m, from);
		if (idx === -1) continue;
		if (!best || idx < best.idx) best = { idx, len: m.length };
	}
	return best;
}

function findBlockEnd(text: string, from: number): number {
	const nextEnd = findNextMarker(text, from, [
		...SECTION_END_MARKERS,
		...SECTION_MARKERS.filter((m) => !["弱点属性", "状態異常"].includes(m)),
	]);
	const hardLimit = Math.min(text.length, from + 250);
	return nextEnd && nextEnd.idx < hardLimit ? nextEnd.idx : hardLimit;
}

function expandSymbols(block: string): string {
	return block.replace(SYMBOL_REGEX, (ch) => SYMBOL_MAP[ch] ?? ch);
}

/**
 * kamikouryaku の数値耐性表 (例: "標準10%魔力20%打撃0%炎40%...聖80%") は
 * **カット率**を表す (高いほど通らない)。qwen2.5:7b は "80%" を「高い効果」と
 * 誤解して聖を弱点として答えてしまうため、パーセント値に明示的なラベルを付与する。
 *
 * しきい値:
 *   0%         → 最大弱点
 *   1%–25%     → 弱点
 *   26%–49%    → 小弱点
 *   50%–79%    → 高耐性
 *   80%+       → ほぼ無効
 *
 * 属性キーワード (標準/打撃/斬撃/刺突/魔力/炎/雷/聖) 直後の "数値%" のみを対象とする。
 * HP や攻撃力など無関係な "%" には触らない。
 */
const RESISTANCE_ATTRS = [
	"標準",
	"打撃",
	"斬撃",
	"刺突",
	"魔力",
	"炎",
	"雷",
	"聖",
	"物理",
] as const;
const RESISTANCE_REGEX = new RegExp(
	`(${RESISTANCE_ATTRS.join("|")})(\\d{1,3})%`,
	"g",
);

export function normalizeResistancePercentages(text: string): string {
	if (!text) return text;
	// 耐性表のコンテキストが近辺にあることを簡易判定 (誤爆防止)
	if (
		!text.includes("耐性") &&
		!text.includes("属性") &&
		!text.includes("カット") &&
		!text.includes("物理")
	) {
		return text;
	}
	return text.replace(RESISTANCE_REGEX, (_, attr: string, pctStr: string) => {
		const pct = parseInt(pctStr, 10);
		if (Number.isNaN(pct) || pct > 100) return `${attr}${pctStr}%`;
		const label = resistanceLabel(pct);
		return `${attr}:${pct}%カット(${label})`;
	});
}

function resistanceLabel(pct: number): string {
	if (pct === 0) return "最大弱点";
	if (pct <= 25) return "弱点";
	if (pct <= 49) return "小弱点";
	if (pct <= 79) return "高耐性";
	return "ほぼ無効";
}

/**
 * 1 チャンクに対して symbol + 数値の両方を正規化する便利関数。
 */
export function normalizeChunkText(text: string): string {
	return normalizeResistancePercentages(normalizeWeaknessSymbols(text));
}
