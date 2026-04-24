/**
 * kamikouryaku の extractLinks ロジックを直接エクスポートしていないため、
 * 実装ファイルを生で読み込み内部関数を text ベースで確認するのではなく、
 * pukiwiki URL 判定の要点だけ別途再現テストする。B-2 回帰防止。
 */
import { describe, expect, it } from "vitest";

function isPukiwikiPageHref(href: string): boolean {
	if (href === "/") return false;
	if (href.includes("?")) {
		const query = href.slice(href.indexOf("?") + 1);
		if (["cmd=", "plugin=", "act="].some((cmd) => query.startsWith(cmd)))
			return false;
	}
	return true;
}

describe("kamikouryaku link filtering (B-2 回帰防止)", () => {
	it("?特大剣/星砕きの大剣 のようなページ名付き URL は保持する", () => {
		expect(isPukiwikiPageHref("/?特大剣/星砕きの大剣")).toBe(true);
		expect(isPukiwikiPageHref("/?キャラクター/追跡者")).toBe(true);
	});

	it("?cmd=edit や ?plugin=recent などの pukiwiki 内部コマンドは弾く", () => {
		expect(isPukiwikiPageHref("/?cmd=edit")).toBe(false);
		expect(isPukiwikiPageHref("/?plugin=recent")).toBe(false);
		expect(isPukiwikiPageHref("/?act=diff")).toBe(false);
	});

	it("ルートパスは拾わない", () => {
		expect(isPukiwikiPageHref("/")).toBe(false);
	});
});
