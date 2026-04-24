import { describe, expect, it } from "vitest";
import { deterministicUuid } from "../src/utils/id.js";

describe("deterministicUuid", () => {
	it("同じ入力で同じ UUID を返す", () => {
		expect(deterministicUuid("chunk:foo:0")).toBe(deterministicUuid("chunk:foo:0"));
	});

	it("別入力で別 UUID を返す", () => {
		expect(deterministicUuid("a")).not.toBe(deterministicUuid("b"));
	});

	it("RFC4122 v5 っぽいフォーマット (version=5, variant=10xx)", () => {
		const u = deterministicUuid("test");
		expect(u).toMatch(
			/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
		);
	});

	it("B-3 回帰防止: 31-bit ハッシュでは衝突する入力でも UUID は異なる", () => {
		// 従来の stringToPointId は (hash << 5) - hash の 31-bit 空間で
		// 16k chunk 規模で約 1% 衝突していた。UUID 化で衝突しないことを確認。
		const ids = new Set<string>();
		for (let i = 0; i < 20000; i++) {
			ids.add(deterministicUuid(`chunk:page-${i}:section-${i % 7}:${i}`));
		}
		expect(ids.size).toBe(20000);
	});
});
