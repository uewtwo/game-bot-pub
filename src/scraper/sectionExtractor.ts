import type * as cheerio from "cheerio";
import type { ScrapedSection } from "./types.js";
import { extractTextWithIcons } from "./textWithIcons.js";

const PREAMBLE_HEADING = "概要";

/**
 * Container の直下 h2〜h4 を見出し境界にセクション分割する。
 * 最初の見出し前に存在するテキスト (infobox 等) は `概要` セクションとして救い上げる。
 */
export function extractSections(
	$: cheerio.CheerioAPI,
	container: ReturnType<cheerio.CheerioAPI>,
): ScrapedSection[] {
	const sections: ScrapedSection[] = [];
	let currentHeading = "";
	let currentLevel = 0;
	let currentContent = "";

	const flush = () => {
		const trimmed = currentContent.trim();
		if (!trimmed) return;
		sections.push({
			heading: currentHeading || PREAMBLE_HEADING,
			content: trimmed,
			level: currentLevel || 2,
		});
	};

	container.children().each((_, el) => {
		const tagName = (
			"tagName" in el ? (el as { tagName: string }).tagName : ""
		).toLowerCase();
		const match = tagName.match(/^h([2-4])$/);

		if (match) {
			flush();
			currentHeading = extractTextWithIcons($, el).trim();
			currentLevel = parseInt(match[1]);
			currentContent = "";
		} else {
			currentContent += `${extractTextWithIcons($, el).replace(/\s+/g, " ")} `;
		}
	});

	flush();
	return sections;
}
