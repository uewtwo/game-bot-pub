import type { ScrapedPage } from "./types.js";

export interface CrawlVisitResult {
	page: ScrapedPage | null;
	links: string[];
}

export interface ParallelCrawlOptions {
	/** 初期 URL (path) のリスト。 */
	start: string[];
	/** 同時実行数 (公開 Wiki 相手なら 2〜4)。 */
	concurrency: number;
	/** 最大ページ数。到達したら新規発行を止める。 */
	maxPages: number;
	/** ログ上のソース識別子。 */
	sourceId: string;
	/** 1 ページ分のスクレイプ処理 (fetch + parse + link 抽出)。 */
	scrape: (path: string) => Promise<CrawlVisitResult | null>;
	/** scrape 1 回ごとに挟むスリープ (レート制御)。 */
	sleepMs?: number;
	/** 進捗ログの粒度 (デフォルト 50)。 */
	progressEvery?: number;
}

/**
 * 共通の並列 BFS クローラ。
 * - 同時実行 N で URL をさばく
 * - 各レスポンスから得た新規リンクをキューに追加
 * - 50 件ごとに進捗ログを出す (scrape 完了まで沈黙してしまう問題への対応)
 */
export async function parallelCrawl(
	options: ParallelCrawlOptions,
): Promise<ScrapedPage[]> {
	const {
		start,
		concurrency,
		maxPages,
		sourceId,
		scrape,
		sleepMs = 0,
		progressEvery = 50,
	} = options;

	const pages: ScrapedPage[] = [];
	const seen = new Set<string>(start);
	const pending: string[] = [...start];
	let active = 0;
	let completed = 0;

	await new Promise<void>((resolve) => {
		const tick = () => {
			// maxPages 到達後は新規発行せず、in-flight が終わり次第 resolve する。
			// (旧実装はここで pending を残したまま while を抜けてデッドロックしていた)
			if (pages.length >= maxPages) {
				pending.length = 0;
			}
			if (pending.length === 0 && active === 0) {
				resolve();
				return;
			}
			while (
				active < concurrency &&
				pending.length > 0 &&
				pages.length < maxPages
			) {
				const path = pending.shift();
				if (path === undefined) break;
				active++;
				(async () => {
					try {
						const result = await scrape(path);
						if (result?.page) pages.push(result.page);
						if (result?.links) {
							for (const link of result.links) {
								if (!seen.has(link) && pages.length < maxPages) {
									seen.add(link);
									pending.push(link);
								}
							}
						}
					} catch (err) {
						console.warn(`[${sourceId}] Failed to scrape ${path}:`, err);
					} finally {
						if (sleepMs > 0) await sleep(sleepMs);
						active--;
						completed++;
						if (completed % progressEvery === 0) {
							console.log(
								`[${sourceId}] ${completed} scraped (${pages.length} kept, ${pending.length} queued)`,
							);
						}
						tick();
					}
				})();
			}
		};
		tick();
	});

	return pages;
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}
