import {
	type ChatInputCommandInteraction,
	Client,
	Collection,
	GatewayIntentBits,
	type Interaction,
	REST,
	Routes,
} from "discord.js";
import { config } from "../config.js";
import { initEmbedder } from "../rag/embedder.js";
import { ensureCollection } from "../rag/vectorStore.js";
import * as askCommand from "./commands/ask.js";
import * as ingestCommand from "./commands/ingest.js";
import { registerReplyContinuation } from "./replyContinuation.js";

interface Command {
	data: { name: string; toJSON(): unknown };
	execute(interaction: ChatInputCommandInteraction): Promise<void>;
}

const commands = new Collection<string, Command>();
commands.set(askCommand.data.name, askCommand);
commands.set(ingestCommand.data.name, ingestCommand);

async function registerCommands(): Promise<void> {
	const rest = new REST().setToken(config.DISCORD_TOKEN);
	const commandData = [...commands.values()].map((c) => c.data.toJSON());

	console.log("[bot] Registering slash commands...");
	await rest.put(Routes.applicationCommands(config.DISCORD_CLIENT_ID), {
		body: commandData,
	});
	console.log("[bot] Commands registered");
}

async function main(): Promise<void> {
	// Initialize services
	console.log("[bot] Initializing...");
	await initEmbedder();
	await ensureCollection();

	const client = new Client({
		intents: [
			GatewayIntentBits.Guilds,
			GatewayIntentBits.GuildMessages,
			// bot 回答へのリプライを follow-up として扱うには message.content を読む必要がある。
			// Discord Developer Portal 側で Message Content Intent (privileged) を ON にすること。
			GatewayIntentBits.MessageContent,
		],
	});

	client.once("ready", (c) => {
		console.log(`[bot] Logged in as ${c.user.tag}`);
		registerReplyContinuation(c);
	});

	client.on("interactionCreate", async (interaction: Interaction) => {
		if (!interaction.isChatInputCommand()) return;

		const command = commands.get(interaction.commandName);
		if (!command) return;

		try {
			await command.execute(interaction);
		} catch (err) {
			console.error(`[bot] Error in command ${interaction.commandName}:`, err);
			const reply = {
				content: "コマンドの実行中にエラーが発生しました。",
				ephemeral: true,
			};
			if (interaction.replied || interaction.deferred) {
				await interaction.followUp(reply);
			} else {
				await interaction.reply(reply);
			}
		}
	});

	await registerCommands();
	await client.login(config.DISCORD_TOKEN);
}

main().catch((err) => {
	console.error("[bot] Fatal error:", err);
	process.exit(1);
});
