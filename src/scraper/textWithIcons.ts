import type * as cheerio from "cheerio";

/**
 * 要素の可視テキストを抽出するが、`<img>` に付く `title`/`alt` をインラインのラベルとして
 * 保持する。fextralife の Negations/Resistances/Stronger-VS 系の infobox はアイコン
 * (title="Fire Icon" 等) だけで列見出しを示すため、素朴な `.text()` だと
 * ラベルが全て落ちて「数字の羅列」だけになり、LLM が弱点を誤認する原因になる。
 */
export function extractTextWithIcons(
	$: cheerio.CheerioAPI,
	el: unknown,
): string {
	// biome-ignore lint/suspicious/noExplicitAny: cheerio generic element typing
	const $clone: any = $(el as never).clone();
	$clone.find("img").each((_: number, img: unknown) => {
		const $img = $(img as never);
		const title = ($img.attr("title") || $img.attr("alt") || "").trim();
		const label = normalizeIconLabel(title);
		if (label) {
			$img.replaceWith(` ${label} `);
		}
	});
	return $clone.text();
}

function normalizeIconLabel(raw: string): string {
	if (!raw) return "";
	// "Fire Icon" / "Holy Icon" → "Fire" / "Holy"
	return raw
		.replace(/\s*icon\s*$/i, "")
		.replace(/\s+/g, " ")
		.trim();
}
