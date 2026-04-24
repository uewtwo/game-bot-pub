import { z } from "zod/v4";
import "dotenv/config";

const envSchema = z.object({
	DISCORD_TOKEN: z.string(),
	DISCORD_CLIENT_ID: z.string(),
	QDRANT_URL: z.string().default("http://localhost:6333"),
	OLLAMA_URL: z.string().default("http://localhost:11434"),
	OLLAMA_MODEL: z.string().default("llama3.1:8b"),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
	console.error("Invalid environment variables:", parsed.error.format());
	process.exit(1);
}

export const config = parsed.data;

export const GAMES = {
	nightreign: { name: "Elden Ring Nightreign" },
	sts2: { name: "Slay the Spire 2" },
} as const;

export type GameId = keyof typeof GAMES;
