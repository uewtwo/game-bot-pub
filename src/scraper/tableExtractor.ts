import type * as cheerio from "cheerio";
import { extractTextWithIcons } from "./textWithIcons.js";
import type { ScrapedTable } from "./types.js";

/**
 * cheerio コンテナから <table> 要素を構造化抽出する。
 *
 * - thead/tbody/tr/th/td を可能な限り解釈
 * - thead がない場合は最初の行を見出しと推定
 * - 直前の H2-H4 見出しを sectionHeading に記録 (テーブルの文脈判定用)
 * - colspan/rowspan は今回未対応 (シンプル版)
 */
export function extractTables(
	$: cheerio.CheerioAPI,
	container: ReturnType<cheerio.CheerioAPI>,
): ScrapedTable[] {
	const tables: ScrapedTable[] = [];

	container.find("table").each((_, tableEl) => {
		// biome-ignore lint/suspicious/noExplicitAny: cheerio generic element typing varies per version
		const $table: any = $(tableEl as never);

		const sectionHeading = findPrecedingHeading(tableEl);
		const caption =
			String($table.find("caption").first().text()).trim() || undefined;

		let headers: string[] = [];
		const $thead = $table.find("thead").first();
		if ($thead.length > 0) {
			const $headRow = $thead.find("tr").first();
			headers = $headRow
				.find("th, td")
				.toArray()
				.map((c: unknown) => normalizeCell(extractTextWithIcons($, c)));
		}

		let $bodyRows = $table.find("tbody tr");
		if ($bodyRows.length === 0) {
			$bodyRows = $table.find("tr");
		}

		const rows: string[][] = [];
		$bodyRows.each((rowIdx: number, trEl: unknown) => {
			const $tr = $(trEl as never);
			const cells = $tr
				.find("th, td")
				.toArray()
				.map((c: unknown) => normalizeCell(extractTextWithIcons($, c)));
			if (cells.length === 0) return;

			if (headers.length === 0 && rowIdx === 0) {
				headers = cells;
				return;
			}
			rows.push(cells);
		});

		if (headers.length === 0 && rows.length === 0) return;

		tables.push({
			caption,
			sectionHeading,
			headers,
			rows,
		});
	});

	return tables;
}

/**
 * 対象ノードから DOM を遡って直近の H2-H4 見出しテキストを取得する。
 * cheerio 依存を避け、domhandler のプロパティを直接参照する。
 */
function findPrecedingHeading(node: unknown): string | undefined {
	let current = node as DomNode | null;
	while (current) {
		let prev = getPrev(current);
		while (prev) {
			const tag = getTag(prev);
			if (tag && /^h[2-4]$/.test(tag)) {
				return collectText(prev).trim() || undefined;
			}
			// prev 要素の内部に見出しが含まれる場合はその最後のものを使う
			const innerHeading = findLastInnerHeading(prev);
			if (innerHeading) return innerHeading;
			prev = getPrev(prev);
		}
		current = getParent(current);
	}
	return undefined;
}

interface DomNode {
	type?: string;
	tagName?: string;
	name?: string;
	data?: string;
	prev?: DomNode | null;
	parent?: DomNode | null;
	children?: DomNode[];
}

function getPrev(n: DomNode): DomNode | null {
	return n.prev ?? null;
}

function getParent(n: DomNode): DomNode | null {
	return n.parent ?? null;
}

function getTag(n: DomNode): string | undefined {
	const tag = n.tagName ?? n.name;
	return tag ? tag.toLowerCase() : undefined;
}

function collectText(n: DomNode): string {
	if (!n) return "";
	if (n.type === "text") return n.data ?? "";
	if (!n.children || n.children.length === 0) return "";
	return n.children.map(collectText).join("");
}

function findLastInnerHeading(n: DomNode): string | undefined {
	if (!n.children) return undefined;
	let last: string | undefined;
	const stack: DomNode[] = [...n.children];
	while (stack.length > 0) {
		const cur = stack.pop()!;
		const tag = getTag(cur);
		if (tag && /^h[2-4]$/.test(tag)) {
			const text = collectText(cur).trim();
			if (text) last = text;
		}
		if (cur.children) stack.push(...cur.children);
	}
	return last;
}

function normalizeCell(text: string): string {
	return text.replace(/\s+/g, " ").trim();
}
