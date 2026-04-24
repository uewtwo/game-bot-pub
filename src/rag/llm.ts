import { config } from "../config.js";

interface OllamaGenerateResponse {
	response: string;
}

export interface LlmOptions {
	temperature?: number;
	topP?: number;
	maxTokens?: number;
	numCtx?: number;
	stop?: string[];
}

export type ChatRole = "system" | "user" | "assistant" | "tool";

export interface ChatMessage {
	role: ChatRole;
	content: string;
	/** tool メッセージのみ。呼ばれたツール名 */
	name?: string;
	/** assistant メッセージで tool を呼んだ場合 */
	tool_calls?: ToolCall[];
}

export interface ToolCall {
	function: {
		name: string;
		arguments: Record<string, unknown>;
	};
}

export interface ToolSchema {
	type: "function";
	function: {
		name: string;
		description: string;
		parameters: {
			type: "object";
			properties: Record<string, unknown>;
			required?: string[];
		};
	};
}

export interface ChatResult {
	content: string;
	toolCalls: ToolCall[];
}

interface OllamaChatResponse {
	message: {
		role: string;
		content: string;
		tool_calls?: Array<{
			function: {
				name: string;
				arguments: Record<string, unknown> | string;
			};
		}>;
	};
	done: boolean;
}

export async function callLLM(
	prompt: string,
	options: LlmOptions = {},
): Promise<string> {
	const {
		temperature = 0.3,
		topP = 0.9,
		maxTokens = 1024,
		numCtx = 8192,
		stop,
	} = options;

	const res = await fetch(`${config.OLLAMA_URL}/api/generate`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({
			model: config.OLLAMA_MODEL,
			prompt,
			stream: false,
			options: {
				temperature,
				top_p: topP,
				num_predict: maxTokens,
				num_ctx: numCtx,
				stop,
			},
		}),
	});

	if (!res.ok) {
		const body = await res.text();
		throw new Error(`Ollama error (${res.status}): ${body}`);
	}

	const data = (await res.json()) as OllamaGenerateResponse;
	return data.response;
}

export async function callLLMWithTools(
	messages: ChatMessage[],
	tools: ToolSchema[],
	options: LlmOptions = {},
): Promise<ChatResult> {
	const {
		temperature = 0.3,
		topP = 0.9,
		maxTokens = 1024,
		numCtx = 8192,
		stop,
	} = options;

	const res = await fetch(`${config.OLLAMA_URL}/api/chat`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({
			model: config.OLLAMA_MODEL,
			messages,
			tools,
			stream: false,
			options: {
				temperature,
				top_p: topP,
				num_predict: maxTokens,
				num_ctx: numCtx,
				stop,
			},
		}),
	});

	if (!res.ok) {
		const body = await res.text();
		throw new Error(`Ollama chat error (${res.status}): ${body}`);
	}

	const data = (await res.json()) as OllamaChatResponse;
	const rawCalls = data.message.tool_calls ?? [];
	const toolCalls: ToolCall[] = rawCalls.map((tc) => ({
		function: {
			name: tc.function.name,
			arguments: normalizeArgs(tc.function.arguments),
		},
	}));
	return {
		content: data.message.content ?? "",
		toolCalls,
	};
}

function normalizeArgs(
	args: Record<string, unknown> | string,
): Record<string, unknown> {
	if (typeof args !== "string") return args;
	const trimmed = args.trim();
	if (!trimmed) return {};
	try {
		const parsed = JSON.parse(trimmed);
		return typeof parsed === "object" && parsed !== null
			? (parsed as Record<string, unknown>)
			: {};
	} catch {
		return {};
	}
}

// Lenient JSON extractor: handles code fences, leading/trailing prose, and trailing commas.
export function extractJson<T = unknown>(text: string): T | null {
	const cleaned = text
		.replace(/```(?:json)?\s*/gi, "")
		.replace(/```/g, "")
		.trim();

	const firstBrace = cleaned.search(/[[{]/);
	if (firstBrace === -1) return null;

	const lastBrace = Math.max(
		cleaned.lastIndexOf("}"),
		cleaned.lastIndexOf("]"),
	);
	if (lastBrace <= firstBrace) return null;

	const slice = cleaned.slice(firstBrace, lastBrace + 1);
	try {
		return JSON.parse(slice) as T;
	} catch {
		try {
			return JSON.parse(slice.replace(/,\s*([}\]])/g, "$1")) as T;
		} catch {
			return null;
		}
	}
}
