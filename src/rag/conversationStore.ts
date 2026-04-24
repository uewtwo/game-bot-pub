import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { GameId } from "../config.js";
import type { ChatMessage } from "./llm.js";

const CONVERSATION_DIR = join(process.cwd(), "data", "conversations");
const DEFAULT_KEEP_TURNS = 10;
const DEFAULT_HISTORY_TURNS_FOR_AGENT = 5;

export interface Turn {
	ts: string;
	question: string;
	answer: string;
}

/**
 * セッションにひもづくアンビエントな選択 (game / patchVersion)。
 * /ask で user が選んだ値を保存しておき、リプライでの follow-up 時に
 * これを参照して同じ game/version で回答する。
 */
export interface SessionContext {
	game?: GameId;
	patchVersion?: string;
	language?: "ja" | "en";
}

interface ConversationFile {
	sessionKey: string;
	turns: Turn[];
	context?: SessionContext;
}

function pathForKey(sessionKey: string): string {
	const hash = createHash("sha1").update(sessionKey).digest("hex");
	return join(CONVERSATION_DIR, `${hash}.json`);
}

async function loadFile(sessionKey: string): Promise<ConversationFile | null> {
	const path = pathForKey(sessionKey);
	try {
		const raw = await readFile(path, "utf8");
		return JSON.parse(raw) as ConversationFile;
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
		console.warn(`[conversationStore] failed to load ${path}:`, err);
		return null;
	}
}

export async function loadTurns(sessionKey: string): Promise<Turn[]> {
	const file = await loadFile(sessionKey);
	return file?.turns ?? [];
}

/**
 * 既存 turns を破棄して新しいセッションを始める。
 * context はその直後の appendTurn で上書きされる想定で、ここでは触らない。
 *
 * 呼び出し経路: /ask slash command で毎回呼ぶ。これにより
 * 「同じチャンネルで過去に /ask した内容」が次の /ask に混入するのを防ぐ。
 * リプライ継続は同じ session 上で後続 appendTurn するだけなので、
 * /ask リセット → 回答保存 → リプライ → 履歴ロード の流れが自然に成立する。
 */
export async function resetTurns(sessionKey: string): Promise<void> {
	const path = pathForKey(sessionKey);
	const existing = await loadFile(sessionKey);
	if (!existing) return;
	const file: ConversationFile = {
		sessionKey,
		turns: [],
		...(existing.context ? { context: existing.context } : {}),
	};
	await mkdir(dirname(path), { recursive: true });
	await writeFile(path, JSON.stringify(file, null, 2), "utf8");
}

export async function loadContext(
	sessionKey: string,
): Promise<SessionContext | null> {
	const file = await loadFile(sessionKey);
	return file?.context ?? null;
}

export async function appendTurn(
	sessionKey: string,
	turn: Turn,
	keepTurns?: number,
	context?: SessionContext,
): Promise<void> {
	const path = pathForKey(sessionKey);
	const existing = await loadFile(sessionKey);
	const keep = keepTurns ?? DEFAULT_KEEP_TURNS;
	const turns = [...(existing?.turns ?? []), turn].slice(-keep);
	const mergedContext = context ?? existing?.context;
	const file: ConversationFile = {
		sessionKey,
		turns,
		...(mergedContext ? { context: mergedContext } : {}),
	};
	await mkdir(dirname(path), { recursive: true });
	await writeFile(path, JSON.stringify(file, null, 2), "utf8");
}

/**
 * 直近 N 件の turn を agent の ChatMessage[] 形式に変換する。
 * system プロンプトの直後、current user question の直前に差し込むための列。
 */
export async function loadHistoryForAgent(
	sessionKey: string,
	turns: number = DEFAULT_HISTORY_TURNS_FOR_AGENT,
): Promise<ChatMessage[]> {
	const recent = (await loadTurns(sessionKey)).slice(-turns);
	const messages: ChatMessage[] = [];
	for (const t of recent) {
		messages.push({ role: "user", content: t.question });
		messages.push({ role: "assistant", content: t.answer });
	}
	return messages;
}
