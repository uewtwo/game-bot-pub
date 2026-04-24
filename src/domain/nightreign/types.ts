/**
 * Nightreign ドメインの構造化型定義。
 * Wiki のテーブルを解釈してここへ流し込み、ツール経由で LLM に渡す。
 */

export const STAT_KEYS = ["str", "dex", "int", "fai", "arc"] as const;
export type StatKey = (typeof STAT_KEYS)[number];

export type ScalingGrade = "S" | "A" | "B" | "C" | "D" | "E" | "-";

export interface StatScaling {
	str: ScalingGrade;
	dex: ScalingGrade;
	int: ScalingGrade;
	fai: ScalingGrade;
	arc: ScalingGrade;
}

/**
 * 夜渡り (Nightfarer) キャラクターのステータス補正。
 * Wiki からスクレイプしたランクを保持する。
 */
export interface CharacterStats {
	/** キャラクター名 (日本語優先) */
	name: string;
	/** 英名エイリアス (あれば) */
	aliases: string[];
	/** ステータス補正ランク */
	scaling: StatScaling;
	/** 情報の出典 URL */
	sourceUrl: string;
	sourceLabel: string;
}

/**
 * 武器。物理・魔力・炎・雷・聖の攻撃力と能力補正、祈祷依存フラグを持つ。
 */
export interface Weapon {
	name: string;
	/** 武器カテゴリ (例: 大剣、重槍、杖、聖印) */
	type?: string;
	scaling: StatScaling;
	/** 攻撃力 (数値がページに無ければ undefined) */
	attackPower?: {
		physical?: number;
		magic?: number;
		fire?: number;
		lightning?: number;
		holy?: number;
	};
	/** 祈祷発動に必要な装備か (聖印・タリスマン系) */
	requiresIncantation: boolean;
	/** 魔術発動に必要な装備か (杖) */
	requiresSorcery: boolean;
	sourceUrl: string;
	sourceLabel: string;
}

export interface DomainSnapshot {
	characters: CharacterStats[];
	weapons: Weapon[];
	/** スナップショット生成時刻 (ISO) */
	updatedAt: string;
}
