/**
 * Vectors for search by meaning (V1.4.1 design §4.1). Pure, plain loops over Float32Arrays.
 * Stored as base64 of little-endian float32 values (the driver binds only text and numbers).
 */

/** Base64 of the vector's float32 values, little-endian on every computer. */
export function encode(vector: ArrayLike<number>): string {
  const bytes = new Uint8Array(vector.length * 4);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < vector.length; i++) view.setFloat32(i * 4, vector[i]!, true);
  let binary = '';
  // In slices: String.fromCharCode takes only so many arguments.
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** The vector `encode` stored. Throws on text that isn't whole float32 values. */
export function decode(text: string): Float32Array {
  const binary = atob(text);
  if (binary.length % 4 !== 0) throw new Error('Not a vector');
  const view = new DataView(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) view.setUint8(i, binary.charCodeAt(i));
  const out = new Float32Array(binary.length / 4);
  for (let i = 0; i < out.length; i++) out[i] = view.getFloat32(i * 4, true);
  return out;
}

/** Scales the vector to length 1, in place, so cosine is a dot product. A zero vector stays zero. */
export function normalize<T extends Float32Array>(vector: T): T {
  let sum = 0;
  for (let i = 0; i < vector.length; i++) sum += vector[i]! * vector[i]!;
  const length = Math.sqrt(sum);
  if (length > 0) for (let i = 0; i < vector.length; i++) vector[i]! /= length;
  return vector;
}

/** Cosine similarity, from -1 to 1; 0 when either vector is zero. */
export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) throw new Error('Vectors of different lengths');
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return na > 0 && nb > 0 ? dot / Math.sqrt(na * nb) : 0;
}

export interface Match {
  /** The row in the index. */
  row: number;
  similarity: number;
}

/**
 * The `k` rows of `index` (rows × `dims`, normalised) most similar to `query` (normalised),
 * most similar first, at or above `threshold`. With `groups` (a number per row, such as its
 * entry), only each group's best row counts.
 */
export function topK(
  query: Float32Array,
  index: Float32Array,
  dims: number,
  k: number,
  { threshold = -Infinity, groups }: { threshold?: number; groups?: ArrayLike<number> } = {},
): Match[] {
  if (query.length !== dims) throw new Error('Query of the wrong length');
  const rows = Math.floor(index.length / dims);
  const best = new Map<number, Match>();
  const all: Match[] = [];
  for (let r = 0; r < rows; r++) {
    let dot = 0;
    const base = r * dims;
    for (let i = 0; i < dims; i++) dot += query[i]! * index[base + i]!;
    if (dot < threshold) continue;
    const match = { row: r, similarity: dot };
    if (!groups) all.push(match);
    else {
      const g = groups[r]!;
      const seen = best.get(g);
      if (!seen || dot > seen.similarity) best.set(g, match);
    }
  }
  const found = groups ? [...best.values()] : all;
  return found.sort((a, b) => b.similarity - a.similarity || a.row - b.row).slice(0, k);
}
