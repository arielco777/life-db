/** Models Life DB offers to download (AI-3). All support structured outputs. */
export interface RecommendedModel {
  name: string;
  /** Download size in bytes, rounded as the Ollama library shows it. */
  downloadBytes: number;
  note: string;
}

/** A model's size as Ollama shows it, in decimal gigabytes. */
export const modelSize = (bytes: number) => `${(bytes / 1e9).toFixed(1)} GB`;

/**
 * The first one is marked Recommended. Names, sizes and licences are checked when a release is
 * built: a licence must allow everyday personal use (qwen2.5:3b's allows only research).
 */
export const RECOMMENDED_MODELS: readonly RecommendedModel[] = [
  { name: 'qwen2.5:7b', downloadBytes: 4.7e9, note: 'Best answers; needs 16 GB of memory' },
];
