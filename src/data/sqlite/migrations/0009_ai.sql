-- AI companion (V1.4.0, design §2.1). Chats are saved locally (AI-8).

CREATE TABLE ai_chats (
  id          TEXT PRIMARY KEY,                 -- UUID v7, newId()
  title       TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,                    -- last message; used by cleanup (AI-8)
  deleted_at  TEXT
);
CREATE INDEX ix_ai_chats_updated ON ai_chats(updated_at DESC) WHERE deleted_at IS NULL;

CREATE TABLE ai_messages (
  id          TEXT PRIMARY KEY,                 -- UUID v7
  chat_id     TEXT NOT NULL REFERENCES ai_chats(id),
  seq         INTEGER NOT NULL,                 -- order in the chat
  role        TEXT NOT NULL CHECK (role IN ('user','assistant')),
  kind        TEXT NOT NULL DEFAULT 'text' CHECK (kind IN ('text','clarify','notice','error')),
  content     TEXT NOT NULL,                    -- the question, the answer, or the message
  status      TEXT NOT NULL DEFAULT 'done' CHECK (status IN ('done','stopped','error')),
  route       TEXT,                             -- assistant: the resolved RouteResult (JSON), for follow-ups
  sources     TEXT,                             -- assistant: the facts given (JSON: sentence + link), for "Based on"
  options     TEXT,                             -- clarify: the choices (JSON)
  model       TEXT,                             -- assistant: the model that wrote it
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT
);
CREATE UNIQUE INDEX ux_ai_messages_seq ON ai_messages(chat_id, seq);

-- Journal excerpts an answer was given, kept apart from `sources` so a journal delete or
-- "Keep from companion" can clear them with plain SQL (design §2.3).
CREATE TABLE ai_message_excerpts (
  id          TEXT PRIMARY KEY,                 -- UUID v7
  message_id  TEXT NOT NULL REFERENCES ai_messages(id),
  entry_id    TEXT NOT NULL REFERENCES journal_entries(id),
  n           INTEGER NOT NULL,                 -- its citation number in the answer
  entry_date  TEXT NOT NULL,
  title       TEXT,
  text        TEXT NOT NULL,                    -- the excerpt as sent
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT
);
CREATE INDEX ix_ai_excerpts_message ON ai_message_excerpts(message_id) WHERE deleted_at IS NULL;
CREATE INDEX ix_ai_excerpts_entry ON ai_message_excerpts(entry_id) WHERE deleted_at IS NULL;

ALTER TABLE journal_entries ADD COLUMN keep_from_ai INTEGER NOT NULL DEFAULT 0
  CHECK (keep_from_ai IN (0, 1));               -- AI-15
