import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { CharacterStats, DomainSnapshot, Weapon } from "./types.js";

/**
 * Nightreign の構造化データを単一 JSON スナップショットとして永続化する。
 * キャラ数 (8) + 武器数 (数百) のスケールなら、都度ファイル読み込みで十分。
 */

const DEFAULT_PATH = "./data/nightreign.json";

let cached: DomainSnapshot | null = null;
let cachedPath: string | null = null;

export async function saveSnapshot(
	snapshot: DomainSnapshot,
	path: string = DEFAULT_PATH,
): Promise<void> {
	await mkdir(dirname(path), { recursive: true });
	await writeFile(path, JSON.stringify(snapshot, null, 2), "utf8");
	cached = snapshot;
	cachedPath = path;
}

export async function loadSnapshot(
	path: string = DEFAULT_PATH,
): Promise<DomainSnapshot> {
	if (cached && cachedPath === path) return cached;

	try {
		const raw = await readFile(path, "utf8");
		const parsed = JSON.parse(raw) as DomainSnapshot;
		cached = parsed;
		cachedPath = path;
		return parsed;
	} catch (err) {
		const code = (err as NodeJS.ErrnoException).code;
		if (code === "ENOENT") {
			const empty: DomainSnapshot = {
				characters: [],
				weapons: [],
				updatedAt: new Date(0).toISOString(),
			};
			cached = empty;
			cachedPath = path;
			return empty;
		}
		throw err;
	}
}

export function invalidateCache(): void {
	cached = null;
	cachedPath = null;
}

export function buildSnapshot(
	characters: CharacterStats[],
	weapons: Weapon[],
): DomainSnapshot {
	return {
		characters,
		weapons,
		updatedAt: new Date().toISOString(),
	};
}
