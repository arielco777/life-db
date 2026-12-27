/** Models Life DB offers to download (AI-3). All support structured outputs. */
export interface RecommendedModel {
  name: string;
  /** Download size in bytes, rounded as the Ollama library shows it. */
  downloadBytes: number;
  note: string;
}

/** A model's size as Ollama shows it, in decimal gigabytes. */
export const modelSize = (bytes: number) => `${(bytes / 1e9).toFixed(1)} GB`;

/** The first one is marked Recommended. Names and sizes are checked when a release is built. */
export const RECOMMENDED_MODELS: readonly RecommendedModel[] = [
  { name: 'qwen2.5:3b', downloadBytes: 1.9e9, note: 'Good on most laptops (8 GB of memory)' },
  { name: 'llama3.2:3b', downloadBytes: 2.0e9, note: 'Good on most laptops' },
  { name: 'qwen2.5:7b', downloadBytes: 4.7e9, note: 'Better answers; needs 16 GB of memory' },
];
