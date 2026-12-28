/** Models Life DB offers to download (AI-3). All support structured outputs. */
export interface RecommendedModel {
  name: string;
  /** Download size in bytes, rounded as the Ollama library shows it. */
  downloadBytes: number;
  note: string;
}

/** A search model (SEM-1). Some expect documents or queries to be marked by a prefix. */
export interface RecommendedEmbedModel extends RecommendedModel {
  documentPrefix: string;
  queryPrefix: string;
  /**
   * Which results count as similar in meaning when the chat model can't recheck them (design
   * §4.2): at least `floor`, and within `margin` of the search's best. Tuned with the prefixes on.
   */
  floor: number;
  margin: number;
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
    name: 'mxbai-embed-large:latest',
    downloadBytes: 669e6,
    note: 'English',
    documentPrefix: '',
    queryPrefix: 'Represent this sentence for searching relevant passages: ',
    floor: 0.47,
    margin: 0.07,
  },
];

/** For a search model Life DB doesn't know: no prefixes. */
const UNKNOWN_EMBED_MODEL = { documentPrefix: '', queryPrefix: '', floor: 0.47, margin: 0.07 };

/**
 * How to use a search model: its prefixes and its cutoff. Other programs name the recommended
 * model their own way ("mxbai-embed-large-v1", "mxbai-embed-large-v1-f16.gguf"), so any name
 * containing it gets its settings (AI-24).
 */
export const embedModelInfo = (
  name: string,
): Pick<RecommendedEmbedModel, 'documentPrefix' | 'queryPrefix' | 'floor' | 'margin'> =>
  RECOMMENDED_EMBED_MODELS.find((m) => name.toLowerCase().includes(m.name.split(':')[0]!)) ??
  UNKNOWN_EMBED_MODEL;
