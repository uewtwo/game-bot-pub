import * as cheerio from "cheerio";
import { describe, expect, it } from "vitest";
import { extractSections } from "../src/scraper/sectionExtractor.js";

describe("extractSections", () => {
	it("最初の見出し前テキストを『概要』セクションとして救い上げる (B-1 回帰防止)", () => {
		const html = `
<div id="root">
  <div class="infobox">Scaling STR B DEX D INT D FAI - ARC -</div>
  <p>Intro paragraph before any heading.</p>
  <h2>Locations</h2>
  <p>Found in location X.</p>
</div>`;
		const $ = cheerio.load(html);
		const container = $("#root");
		const sections = extractSections($, container);

		expect(sections.length).toBeGreaterThanOrEqual(2);
		expect(sections[0].heading).toBe("概要");
		expect(sections[0].content).toContain("Scaling STR B DEX D");
		expect(sections[0].content).toContain("Intro paragraph");
		expect(sections[1].heading).toBe("Locations");
		expect(sections[1].content).toContain("Found in location X");
	});

	it("プレアンブル無しでも従来通り動く", () => {
		const html = `
<div id="root">
  <h2>Stats</h2>
  <p>Stat body.</p>
  <h3>Sub</h3>
  <p>Sub body.</p>
</div>`;
		const $ = cheerio.load(html);
		const container = $("#root");
		const sections = extractSections($, container);

		expect(sections.map((s) => s.heading)).toEqual(["Stats", "Sub"]);
		expect(sections[0].level).toBe(2);
		expect(sections[1].level).toBe(3);
	});

	it("本文が空のセクションはスキップ", () => {
		const html = `
<div id="root">
  <h2>Empty</h2>
  <h2>Filled</h2>
  <p>content</p>
</div>`;
		const $ = cheerio.load(html);
		const sections = extractSections($, $("#root"));
		expect(sections.map((s) => s.heading)).toEqual(["Filled"]);
	});
});
