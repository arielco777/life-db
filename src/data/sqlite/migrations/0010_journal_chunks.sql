-- Search by meaning (V1.4.1, design §2.1). A cache derived from the journal: not exported,
-- hard-deleted, rebuilt when needed (SEM-3, SEM-9). The only tables in the app without soft
-- deletes. Chunk text isn't stored: it's cut again from the entry when a snippet is needed.

CREATE TABLE journal_chunks (
  id            TEXT PRIMARY KEY,           -- naturalId('journal_chunk', entry_id, seq, model)
  entry_id      TEXT NOT NULL REFERENCES journal_entries(id),
  seq           INTEGER NOT NULL,           -- order within the entry
  model         TEXT NOT NULL,              -- the search model that made the vector
  content_hash  TEXT NOT NULL,              -- of the chunk's text, to skip unchanged chunks
  start         INTEGER NOT NULL,           -- character offset in "title\n\nbody", for snippets
  length        INTEGER NOT NULL,
  vector        TEXT NOT NULL,              -- base64 of little-endian float32[dims]
  dims          INTEGER NOT NULL,
  created_at    TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_journal_chunks ON journal_chunks(entry_id, model, seq);
CREATE INDEX ix_journal_chunks_model ON journal_chunks(model);

-- One row per indexed entry, written even when it has no chunks (empty entry) or none changed,
-- so "pending" always empties and progress reaches the total.
CREATE TABLE journal_index_state (
  entry_id      TEXT NOT NULL REFERENCES journal_entries(id),
  model         TEXT NOT NULL,
  model_digest  TEXT NOT NULL,              -- Ollama's digest of the model that made the vectors
  indexed_at    TEXT NOT NULL,
  PRIMARY KEY (entry_id, model)
);
