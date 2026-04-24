import * as cheerio from "cheerio";
import { describe, expect, it } from "vitest";
import { extractSections } from "../src/scraper/sectionExtractor.js";
import { extractTables } from "../src/scraper/tableExtractor.js";

/**
 * fextralife のボスページは Negations / Resistances 表で列見出しを `<img title="Fire Icon">` の
 * ようなアイコンだけで表現している。従来の `.text()` ベース抽出ではラベルが全て落ちて
 * 数字の羅列だけが残り、LLM がグラディウスを「魔力・雷弱点」と誤認する原因になっていた。
 */
describe("icon title preservation", () => {
	const gladiusLikeHtml = `
<div id="root">
  <h3>Defenses</h3>
  <table>
    <tbody>
      <tr>
        <td colspan="4"><h4>Negations</h4></td>
      </tr>
      <tr>
        <td><img title="Standard Icon"></td>
        <td><img title="Slash Icon"></td>
        <td><img title="Strike Icon"></td>
        <td><img title="Pierce Icon"></td>
      </tr>
      <tr>
        <td>0</td><td>0</td><td>0</td><td>-10</td>
      </tr>
      <tr>
        <td><img title="Magic Icon"></td>
        <td><img title="Fire Icon"></td>
        <td><img title="Lightning Icon"></td>
        <td><img title="Holy Icon"></td>
      </tr>
      <tr>
        <td>0</td><td>50</td><td>0</td><td>-35</td>
      </tr>
    </tbody>
  </table>
</div>`;

	it("sectionExtractor がアイコン title を列見出しとして残す", () => {
		const $ = cheerio.load(gladiusLikeHtml);
		const sections = extractSections($, $("#root"));
		const joined = sections.map((s) => s.content).join(" ");
		for (const label of [
			"Standard",
			"Slash",
			"Strike",
			"Pierce",
			"Magic",
			"Fire",
			"Lightning",
			"Holy",
		]) {
			expect(joined).toContain(label);
		}
		expect(joined).toContain("-10");
		expect(joined).toContain("50");
		expect(joined).toContain("-35");
	});

	it("tableExtractor もアイコン title を cell テキストとして復元する", () => {
		const $ = cheerio.load(gladiusLikeHtml);
		const tables = extractTables($, $("#root"));
		expect(tables.length).toBeGreaterThan(0);
		const flat = tables
			.flatMap((t) => [t.headers.join(" "), ...t.rows.map((r) => r.join(" "))])
			.join(" | ");
		for (const label of [
			"Standard",
			"Slash",
			"Magic",
			"Fire",
			"Lightning",
			"Holy",
		]) {
			expect(flat).toContain(label);
		}
	});

	it("アイコン無し要素は従来通り text() が返る", () => {
		const $ = cheerio.load(
			'<div id="root"><h2>Plain</h2><p>just text</p></div>',
		);
		const sections = extractSections($, $("#root"));
		expect(sections[0].heading).toBe("Plain");
		expect(sections[0].content).toContain("just text");
	});
});
