import { describe, expect, it } from "vitest";
import { parseExcludes } from "../src/rag/negationParser.js";

describe("parseExcludes", () => {
	it("「X を使わない」から X を除外に抜く", () => {
		const r = parseExcludes("弓を使わない鉄の目のお勧め武器は？");
		expect(r.excludes).toContain("弓");
		expect(r.positiveQuery).not.toMatch(/弓を使わない/);
		expect(r.positiveQuery).toContain("鉄の目");
	});

	it("「X に頼らない」パターン", () => {
		const r = parseExcludes("復讐者にお勧めの祈祷に頼らない武器は？");
		expect(r.excludes).toContain("祈祷");
		expect(r.positiveQuery).not.toMatch(/祈祷に頼らない/);
		expect(r.positiveQuery).toContain("復讐者");
	});

	it("「X 以外」パターン", () => {
		const r = parseExcludes("曲剣で技量以外の補正値が高い武器");
		expect(r.excludes).toContain("技量");
		expect(r.positiveQuery).toContain("曲剣");
	});

	it("「X 抜き」パターン", () => {
		const r = parseExcludes("魔術抜きのビルドを教えて");
		expect(r.excludes).toContain("魔術");
	});

	it("否定が無ければ positiveQuery は元クエリと同じ", () => {
		const r = parseExcludes("グラディウスの弱点を教えて");
		expect(r.excludes).toHaveLength(0);
		expect(r.positiveQuery).toBe("グラディウスの弱点を教えて");
	});

	it("英語 'without X'", () => {
		const r = parseExcludes("recommended weapons without faith scaling");
		const normalized = r.excludes.map((e) => e.toLowerCase());
		expect(normalized.some((e) => e.includes("faith"))).toBe(true);
	});
});
