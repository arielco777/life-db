/** Models Life DB offers to download (AI-3). All support structured outputs. */
export interface RecommendedModel {
  name: string;
  /** Download size in bytes, rounded as the Ollama library shows it. */
  downloadBytes: number;
  note: string;
}

/** A search model (SEM-1). It expects texts marked as documents or queries by a prefix. */
export interface RecommendedEmbedModel extends RecommendedModel {
  documentPrefix: string;
  queryPrefix: string;
  /** The least similarity that counts as similar in meaning, with the prefixes on. */
  threshold: number;
}

/** A model's size as Ollama shows it, in decimal units: 4.7 GB, 274 MB. */
export const modelSize = (bytes: number) => {
  const mb = Math.round(bytes / 1e6);
  return mb < 1000 ? `${mb} MB` : `${(bytes / 1e9).toFixed(1)} GB`;
};

/**
 * The first one is marked Recommended. Names, sizes and licences are checked when a release is
 * built: a licence must allow everyday personal use (qwen2.5:3b's allows only research).
 */
export const RECOMMENDED_MODELS: readonly RecommendedModel[] = [
  { name: 'qwen2.5:7b', downloadBytes: 4.7e9, note: 'Best answers; needs 16 GB of memory' },
];

/**
 * Search models. The name has its tag, because that's how Ollama lists an untagged download
 * and models are compared by exact name.
 */
export const RECOMMENDED_EMBED_MODELS: readonly RecommendedEmbedModel[] = [
  {
    name: 'nomic-embed-text:latest',
    downloadBytes: 274e6,
    note: 'Small and fast',
    documentPrefix: 'search_document: ',
    queryPrefix: 'search_query: ',
    threshold: 0.55,
  },
];

/** For a search model Life DB doesn't know: no prefixes. */
const UNKNOWN_EMBED_MODEL = { documentPrefix: '', queryPrefix: '', threshold: 0.55 };

/** How to use a search model: its prefixes and its threshold. */
export const embedModelInfo = (
  name: string,
): Pick<RecommendedEmbedModel, 'documentPrefix' | 'queryPrefix' | 'threshold'> =>
  RECOMMENDED_EMBED_MODELS.find((m) => m.name === name) ?? UNKNOWN_EMBED_MODEL;
