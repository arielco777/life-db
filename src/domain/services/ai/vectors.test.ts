import { cosine, decode, encode, normalize, topK } from './vectors';

// V1.4.1 design §4.1.

describe('encode and decode', () => {
  it('round-trip float32 values through base64, little-endian', () => {
    const v = new Float32Array([1, -0.5, 0.25, 3.5e-8, -1234.5]);
    expect(decode(encode(v))).toEqual(v);
    // 1.0f is 00 00 80 3f in little-endian.
    expect(encode([1])).toBe('AACAPw==');
    expect(encode([])).toBe('');
    expect(decode('')).toEqual(new Float32Array());
  });

  it('handles vectors of 4,096 values', () => {
    const v = Float32Array.from({ length: 4096 }, (_, i) => Math.sin(i));
    expect(decode(encode(v))).toEqual(v);
  });

  it('refuses text that is not whole float32 values', () => {
    expect(() => decode(btoa('abc'))).toThrow('Not a vector');
    expect(() => decode('%%%')).toThrow();
  });
});

describe('normalize and cosine', () => {
  it('scale to length 1, so cosine is the dot product', () => {
    const a = normalize(new Float32Array([3, 4]));
    expect([...a]).toEqual([expect.closeTo(0.6), expect.closeTo(0.8)]);
    expect(normalize(new Float32Array([0, 0]))).toEqual(new Float32Array([0, 0]));
  });

  it('cosine runs from -1 to 1, ignores length, and is 0 for a zero vector', () => {
    expect(cosine([1, 0], [2, 0])).toBeCloseTo(1);
    expect(cosine([1, 0], [0, 3])).toBeCloseTo(0);
    expect(cosine([1, 1], [-1, -1])).toBeCloseTo(-1);
    expect(cosine([0, 0], [1, 0])).toBe(0);
    expect(() => cosine([1], [1, 2])).toThrow();
  });
});

describe('topK', () => {
  // Rows: [1,0], [0.8,0.6], [0,1], [-1,0].
  const index = new Float32Array([1, 0, 0.8, 0.6, 0, 1, -1, 0]);
  const query = new Float32Array([1, 0]);

  it('gives the most similar rows first, up to k', () => {
    expect(topK(query, index, 2, 2)).toEqual([
      { row: 0, similarity: 1 },
      { row: 1, similarity: expect.closeTo(0.8) },
    ]);
    expect(topK(query, index, 2, 10).map((m) => m.row)).toEqual([0, 1, 2, 3]);
  });

  it('leaves out rows below the threshold', () => {
    expect(topK(query, index, 2, 10, { threshold: 0.5 }).map((m) => m.row)).toEqual([0, 1]);
  });

  it('counts only the best row of each group', () => {
    // Rows 0 and 1 are one entry, rows 2 and 3 another.
    const groups = [7, 7, 9, 9];
    expect(topK(query, index, 2, 10, { groups })).toEqual([
      { row: 0, similarity: 1 },
      { row: 2, similarity: 0 },
    ]);
  });

  it('is empty for an empty index, and refuses a query of the wrong length', () => {
    expect(topK(query, new Float32Array(), 2, 5)).toEqual([]);
    expect(() => topK(new Float32Array([1, 0, 0]), index, 2, 5)).toThrow();
  });
});
