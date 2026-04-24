import {
	type ChatInputCommandInteraction,
	PermissionFlagsBits,
	SlashCommandBuilder,
} from "discord.js";
import type { GameId } from "../../config.js";
import { ingest } from "../../pipeline/ingest.js";

export const data = new SlashCommandBuilder()
	.setName("ingest")
	.setDescription("Wikiデータを再取込する（管理者のみ）")
	.setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
	.addStringOption((option) =>
		option
			.setName("game")
			.setDescription("対象ゲーム（省略で全ゲーム）")
			.setRequired(false)
			.addChoices(
				{ name: "Elden Ring Nightreign", value: "nightreign" },
				{ name: "Slay the Spire 2", value: "sts2" },
			),
	);

export async function execute(
	interaction: ChatInputCommandInteraction,
): Promise<void> {
	const game = interaction.options.getString("game") as GameId | null;

	await interaction.deferReply({ ephemeral: true });

	try {
		await interaction.editReply({
			content: `データ取込を開始しました... ${game ? `(${game})` : "(全ゲーム)"}`,
		});

		await ingest(game ?? undefined);

		await interaction.followUp({
			content: "データ取込が完了しました!",
			ephemeral: true,
		});
	} catch (err) {
		console.error("[ingest command] Error:", err);
		await interaction.followUp({
			content: "データ取込中にエラーが発生しました。ログを確認してください。",
			ephemeral: true,
		});
	}
}
