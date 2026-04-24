import crypto from "node:crypto";

/**
 * 任意の文字列から決定論的な UUID (v5 相当) を生成する。
 * Qdrant の point ID は uint64 または UUID 文字列のみ受け付けるため、
 * chunk.id (任意文字列) を Qdrant に投入する前にこの関数で UUID 化する。
 * SHA-1 160bit の先頭 128bit を使うので衝突確率は実用上ゼロ。
 */
export function deterministicUuid(str: string): string {
	const bytes = crypto.createHash("sha1").update(str).digest();
	bytes[6] = (bytes[6] & 0x0f) | 0x50;
	bytes[8] = (bytes[8] & 0x3f) | 0x80;
	const h = bytes.toString("hex");
	return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}
