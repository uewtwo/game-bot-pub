import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

const CACHE_ROOT = path.resolve("data/scrape-cache");

interface CacheMeta {
	url: string;
	etag?: string;
	lastModified?: string;
	fetchedAt: string;
}

function cachePaths(source: string, url: string) {
	const hash = crypto.createHash("sha1").update(url).digest("hex");
	const dir = path.join(CACHE_ROOT, source);
	return {
		dir,
		htmlPath: path.join(dir, `${hash}.html`),
		metaPath: path.join(dir, `${hash}.json`),
	};
}

async function readCache(
	source: string,
	url: string,
): Promise<{ html: string; meta: CacheMeta } | null> {
	const { htmlPath, metaPath } = cachePaths(source, url);
	try {
		const [html, metaRaw] = await Promise.all([
			fs.readFile(htmlPath, "utf8"),
			fs.readFile(metaPath, "utf8"),
		]);
		return { html, meta: JSON.parse(metaRaw) as CacheMeta };
	} catch {
		return null;
	}
}

async function writeCache(
	source: string,
	url: string,
	html: string,
	meta: CacheMeta,
): Promise<void> {
	const { dir, htmlPath, metaPath } = cachePaths(source, url);
	await fs.mkdir(dir, { recursive: true });
	await Promise.all([
		fs.writeFile(htmlPath, html, "utf8"),
		fs.writeFile(metaPath, JSON.stringify(meta), "utf8"),
	]);
}

export interface FetchOptions {
	source: string;
	userAgent: string;
	noCache?: boolean;
}

export interface FetchResult {
	html: string;
	fromCache: boolean;
	status: number;
}

/**
 * ETag / Last-Modified ベースの条件付き GET + ディスクキャッシュ。
 * 再実行時に 304 で返ってくれば転送・パース負荷が消えるので、
 * 再スクレイプを気軽に回せる。
 *
 * ``GAMEBOT_NO_CACHE=1`` で強制再取得。
 */
export async function fetchWithCache(
	url: string,
	options: FetchOptions,
): Promise<FetchResult | null> {
	const { source, userAgent } = options;
	const noCache = options.noCache ?? process.env.GAMEBOT_NO_CACHE === "1";
	const cached = noCache ? null : await readCache(source, url);

	const headers: Record<string, string> = { "User-Agent": userAgent };
	if (cached?.meta.etag) headers["If-None-Match"] = cached.meta.etag;
	if (cached?.meta.lastModified)
		headers["If-Modified-Since"] = cached.meta.lastModified;

	const res = await fetch(url, { headers });

	if (res.status === 304 && cached) {
		return { html: cached.html, fromCache: true, status: 304 };
	}

	if (!res.ok) return null;

	const html = await res.text();
	const newMeta: CacheMeta = {
		url,
		etag: res.headers.get("etag") ?? undefined,
		lastModified: res.headers.get("last-modified") ?? undefined,
		fetchedAt: new Date().toISOString(),
	};
	await writeCache(source, url, html, newMeta);
	return { html, fromCache: false, status: res.status };
}
