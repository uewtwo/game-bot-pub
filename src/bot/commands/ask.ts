import {
	type ChatInputCommandInteraction,
	EmbedBuilder,
	SlashCommandBuilder,
} from "discord.js";
import type { GameId } from "../../config.js";
import { ask, type AskResult } from "../../rag/retriever.js";

export const data = new SlashCommandBuilder()
	.setName("ask")
	.setDescription("ゲームwikiの情報を質問する")
	.addStringOption((option) =>
		option
			.setName("game")
			.setDescription("対象ゲーム")
			.setRequired(true)
			.addChoices(
				{ name: "Elden Ring Nightreign", value: "nightreign" },
				{ name: "Slay the Spire 2", value: "sts2" },
			),
	)
	.addStringOption((option) =>
		option.setName("question").setDescription("質問内容").setRequired(true),
	)
	.addStringOption((option) =>
		option
			.setName("version")
			.setDescription("パッチバージョン（例: 1.02）")
			.setRequired(false),
	);

export async function execute(
	interaction: ChatInputCommandInteraction,
): Promise<void> {
	const game = interaction.options.getString("game", true) as GameId;
	const question = interaction.options.getString("question", true);
	const version = interaction.options.getString("version");

	await interaction.deferReply();

	const sessionKey = buildSessionKey(interaction);

	try {
		const result = await ask(question, {
			game,
			patchVersion: version ?? undefined,
			language: "ja",
			sessionKey,
			// /ask は常に新規会話として扱う。過去のやり取りに引きずられる事故
			// (例: 直前の /ask が追跡者だったので次の「グノスター」質問で追跡者文脈が混じる)
			// を防ぐ。リプライ継続は replyContinuation.ts 側で useHistory:true。
			resetHistory: true,
			useHistory: false,
		});

		const embed = buildAnswerEmbed(result, { game, version: version ?? null });

		await interaction.editReply({ embeds: [embed] });
	} catch (err) {
		console.error("[ask] Error:", err);
		await interaction.editReply({
			content: "エラーが発生しました。しばらく後に再度お試しください。",
		});
	}
}

function truncate(text: string, maxLength: number): string {
	if (text.length <= maxLength) return text;
	return text.slice(0, maxLength - 3) + "...";
}

function buildSessionKey(interaction: ChatInputCommandInteraction): string {
	const guild = interaction.guildId ?? "dm";
	const channel = interaction.channelId;
	const user = interaction.user.id;
	return `${guild}:${channel}:${user}`;
}

/**
 * 回答 embed をビルドする。slash command の実行系と、
 * bot メッセージへのリプライ継続系の両方から利用する。
 */
export function buildAnswerEmbed(
	result: AskResult,
	opts: { game: GameId; version: string | null },
): EmbedBuilder {
	const embed = new EmbedBuilder()
		.setColor(0x5865f2)
		.setTitle("回答")
		.setDescription(truncate(result.answer, 4096));

	if (result.sources.length > 0) {
		const sourceText = result.sources
			.slice(0, 5)
			.map(
				(s) =>
					`- [${s.title}${s.section ? ` > ${s.section}` : ""}](${s.url})`,
			)
			.join("\n");

		embed.addFields({
			name: "参考ソース",
			value: truncate(sourceText, 1024),
		});
	}

	const footerParts: string[] = [`Game: ${opts.game}`];
	if (opts.version) footerParts.push(`Version: ${opts.version}`);
	embed.setFooter({ text: footerParts.join(" / ") });

	return embed;
}
