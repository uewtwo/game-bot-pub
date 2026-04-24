import type { Client, Message, OmitPartialGroupDMChannel } from "discord.js";
import type { GameId } from "../config.js";
import { loadContext } from "../rag/conversationStore.js";
import { ask } from "../rag/retriever.js";
import { buildAnswerEmbed } from "./commands/ask.js";

type IncomingMessage = OmitPartialGroupDMChannel<Message<boolean>>;

/**
 * ユーザーが bot の回答メッセージに Discord 上で「返信」したときに、
 * 直前の /ask と同じ sessionKey / game / version を引き継いで継続回答する。
 *
 * これを成立させるために呼び出し側で MessageContent intent を有効化する必要が
 * ある (bot.index.ts)。Discord Developer Portal でも privileged intent の
 * "Message Content Intent" を ON にしないと message.content が空になる点に注意。
 */
export function registerReplyContinuation(client: Client<true>): void {
	client.on("messageCreate", async (message) => {
		try {
			await handleMessage(client, message);
		} catch (err) {
			console.error("[reply] handler failed:", err);
		}
	});
}

async function handleMessage(
	client: Client<true>,
	message: IncomingMessage,
): Promise<void> {
	if (message.author.bot) return;
	if (!message.reference?.messageId) return;
	if (!message.content.trim()) return;

	const referenced = await fetchReferencedMessage(message);
	if (!referenced) return;
	if (referenced.author.id !== client.user.id) return;

	const sessionKey = buildSessionKey(message);
	const context = await loadContext(sessionKey);
	if (!context?.game) {
		await message.reply(
			"このスレッドで継続質問するには、まずこのチャンネルで /ask を実行してください。",
		);
		return;
	}

	const question = message.content.trim();
	console.log(
		`[reply] follow-up from ${message.author.id} in ${message.channelId} game=${context.game}: "${question}"`,
	);

	const typingHandle = startTypingIndicator(message);

	try {
		const result = await ask(question, {
			game: context.game as GameId,
			patchVersion: context.patchVersion,
			language: context.language ?? "ja",
			sessionKey,
			// リプライは継続会話なので履歴を使う
			useHistory: true,
			resetHistory: false,
		});

		const embed = buildAnswerEmbed(result, {
			game: context.game as GameId,
			version: context.patchVersion ?? null,
		});
		await message.reply({ embeds: [embed] });
	} catch (err) {
		console.error("[reply] ask failed:", err);
		await message.reply(
			"エラーが発生しました。しばらく後に再度お試しください。",
		);
	} finally {
		typingHandle.stop();
	}
}

async function fetchReferencedMessage(
	message: IncomingMessage,
): Promise<Message<boolean> | null> {
	const ref = message.reference;
	if (!ref?.messageId) return null;
	try {
		const channel = message.channel;
		if (!channel.isTextBased()) return null;
		return await channel.messages.fetch(ref.messageId);
	} catch (err) {
		console.warn("[reply] failed to fetch referenced message:", err);
		return null;
	}
}

function buildSessionKey(message: IncomingMessage): string {
	const guild = message.guildId ?? "dm";
	const channel = message.channelId;
	const user = message.author.id;
	return `${guild}:${channel}:${user}`;
}

/**
 * agent loop は数十秒かかるので、typing indicator を 8 秒おきに再送する。
 * Discord は sendTyping() 後 ~10 秒で消えるため。
 */
function startTypingIndicator(message: IncomingMessage): { stop: () => void } {
	const channel = message.channel;
	if (!channel.isSendable()) return { stop: () => {} };
	void channel.sendTyping().catch(() => {});
	const interval = setInterval(() => {
		void channel.sendTyping().catch(() => {});
	}, 8000);
	return {
		stop: () => clearInterval(interval),
	};
}
