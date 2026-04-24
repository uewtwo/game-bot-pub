import type { GameId } from "../config.js";
import { runAgent } from "./agent.js";
import {
	appendTurn,
	loadHistoryForAgent,
	resetTurns,
} from "./conversationStore.js";

export interface AskOptions {
	game?: GameId;
	patchVersion?: string;
	language?: "ja" | "en";
	topK?: number;
	/** 会話履歴を読み込む / 書き戻すセッションキー。bot 側で user+channel+guild 組で生成。 */
	sessionKey?: string;
	/**
	 * 直前までの履歴を agent に渡すかどうか。
	 * 既定 false (= 独立質問として扱う)。Discord リプライ等で過去コンテキストを
	 * 継続したい場合のみ true。false の場合は履歴をロードしないが、append は行う。
	 */
	useHistory?: boolean;
	/**
	 * ask の先頭で既存履歴を消す (新しい会話を始める)。
	 * /ask slash command は毎回 true にすることで、直前の別質問の履歴を
	 * 次の /ask に引きずらないようにする。
	 */
	resetHistory?: boolean;
}

export interface AskResult {
	answer: string;
	sources: Array<{
		title: string;
		url: string;
		section?: string;
		score: number;
	}>;
}

export async function ask(
	question: string,
	options: AskOptions = {},
): Promise<AskResult> {
	const {
		game,
		patchVersion,
		language = "ja",
		topK = 5,
		sessionKey,
		useHistory = false,
		resetHistory = false,
	} = options;

	if (sessionKey && resetHistory) {
		try {
			await resetTurns(sessionKey);
		} catch (err) {
			console.warn("[retriever] failed to reset session history:", err);
		}
	}

	const history =
		sessionKey && useHistory ? await loadHistoryForAgent(sessionKey) : [];

	const result = await runAgent(question, {
		game,
		patchVersion,
		language,
		history,
	});

	const answer = result.answer || fallbackMessage(language);

	if (sessionKey && result.answer) {
		try {
			await appendTurn(
				sessionKey,
				{
					ts: new Date().toISOString(),
					question,
					answer: result.answer,
				},
				undefined,
				{ game, patchVersion, language },
			);
		} catch (err) {
			console.warn("[retriever] failed to persist conversation turn:", err);
		}
	}

	const sources = result.sources.slice(0, topK).map((r) => ({
		title: r.metadata.pageTitle,
		url: r.metadata.pageUrl,
		section: r.metadata.section,
		score: r.score,
	}));

	return { answer, sources };
}

function fallbackMessage(language: "ja" | "en"): string {
	return language === "ja"
		? "情報が見つかりませんでした。質問を変えて再度お試しください。"
		: "I could not find the information. Please rephrase and try again.";
}
