import type { SqlStatement } from '../../driver';
import { n, placeholders, u, type RepoContext } from '../context';
import { DomainError } from '@/domain/errors';
import { newId } from '@/domain/ids';
import type { AiChatRepository } from '@/domain/repositories';
import type {
  AiChat,
  AiExcerpt,
  AiMessage,
  AiMessageKind,
  AiMessageStatus,
  AiRole,
  UUID,
} from '@/domain/types';

/** What a removed chat is called: its real title is its first question (design §2.3). */
export const DELETED_CHAT_TITLE = 'Deleted chat';

/**
 * After writes that bypass this repository (an import): whatever is deleted, or belongs to a
 * journal entry kept from the companion, has its private text blanked (design §2.1, §2.3).
 * Rows already blank are left alone.
 */
export function aiPrivacySweepStatements(now: string): SqlStatement[] {
  const goneChats = 'SELECT id FROM ai_chats WHERE deleted_at IS NOT NULL';
  return [
    {
      sql: `UPDATE ai_message_excerpts SET text = '', title = NULL,
                   deleted_at = coalesce(deleted_at, ?), updated_at = ?
            WHERE (text <> '' OR title IS NOT NULL OR deleted_at IS NULL)
              AND (deleted_at IS NOT NULL
                   OR entry_id IN (SELECT id FROM journal_entries WHERE deleted_at IS NOT NULL OR keep_from_ai = 1)
                   OR message_id IN (SELECT id FROM ai_messages WHERE deleted_at IS NOT NULL OR chat_id IN (${goneChats})))`,
      params: [now, now],
    },
    {
      sql: `UPDATE ai_messages SET content = '', route = NULL, sources = NULL, options = NULL,
                   deleted_at = coalesce(deleted_at, ?), updated_at = ?
            WHERE (content <> '' OR route IS NOT NULL OR sources IS NOT NULL OR options IS NOT NULL
                   OR deleted_at IS NULL)
              AND (deleted_at IS NOT NULL OR chat_id IN (${goneChats}))`,
      params: [now, now],
    },
    {
      sql: 'UPDATE ai_chats SET title = ? WHERE deleted_at IS NOT NULL AND title <> ?',
      params: [DELETED_CHAT_TITLE, DELETED_CHAT_TITLE],
    },
  ];
}

interface ChatRow {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

interface MessageRow {
  id: string;
  chat_id: string;
  seq: number;
  role: AiRole;
  kind: AiMessageKind;
  content: string;
  status: AiMessageStatus;
  route: string | null;
  sources: string | null;
  options: string | null;
  model: string | null;
  created_at: string;
  updated_at: string;
}

interface ExcerptRow {
  message_id: string;
  n: number;
  entry_id: string;
  entry_date: string;
  title: string | null;
  text: string;
  deleted_at: string | null;
}

const toChat = (r: ChatRow): AiChat => ({
  id: r.id,
  title: r.title,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

/** JSON columns are written by this repository only; anything unreadable reads as empty. */
function json<T>(text: string | null, fallback: T): T {
  if (text === null) return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

const toMessage = (r: MessageRow, excerpts: AiExcerpt[]): AiMessage => ({
  id: r.id,
  chatId: r.chat_id,
  seq: r.seq,
  role: r.role,
  kind: r.kind,
  content: r.content,
  status: r.status,
  route: json<unknown>(r.route, undefined),
  sources: json(r.sources, []),
  excerpts,
  options: json(r.options, []),
  model: u(r.model),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

function checkTitle(title: string): string {
  const t = title.trim();
  if (t.length < 1 || t.length > 120)
    throw new DomainError('validation', 'A chat’s name must be 1–120 characters');
  return t;
}

/** Chats with the AI companion (V1.4.0, design §2.3). */
export function createAiChatRepository(ctx: RepoContext): AiChatRepository {
  const { db } = ctx;

  const chat = async (id: UUID) =>
    (await db.query<ChatRow>('SELECT * FROM ai_chats WHERE id = ? AND deleted_at IS NULL', [id]))[0];

  const requireChat = async (id: UUID) => {
    const c = await chat(id);
    if (!c) throw new DomainError('not_found', 'Chat not found');
    return c;
  };

  /**
   * Removing blanks everything private in the same transaction: message text, sources,
   * routes, options, excerpt text and titles, and the chat's title (its first question).
   */
  const removeChats = async (allIds: string[]) => {
    if (!allIds.length) return;
    const now = ctx.now();
    const statements: SqlStatement[] = [];
    // In chunks, well under SQLite's parameter limit, all in one transaction.
    for (let i = 0; i < allIds.length; i += 500) {
      const ids = allIds.slice(i, i + 500);
      statements.push(...removeStatements(now, ids));
    }
    await db.transaction(statements);
  };

  const removeStatements = (now: string, ids: string[]): SqlStatement[] => {
    const inChats = `IN (${placeholders(ids.length)})`;
    return [
      {
        sql: `UPDATE ai_message_excerpts SET text = '', title = NULL,
                     deleted_at = coalesce(deleted_at, ?), updated_at = ?
              WHERE message_id IN (SELECT id FROM ai_messages WHERE chat_id ${inChats})`,
        params: [now, now, ...ids],
      },
      {
        sql: `UPDATE ai_messages SET content = '', route = NULL, sources = NULL, options = NULL,
                     deleted_at = coalesce(deleted_at, ?), updated_at = ?
              WHERE chat_id ${inChats}`,
        params: [now, now, ...ids],
      },
      {
        sql: `UPDATE ai_chats SET title = ?, deleted_at = ?, updated_at = ? WHERE id ${inChats}`,
        params: [DELETED_CHAT_TITLE, now, now, ...ids],
      },
    ];
  };

  const liveChatIds = async (where = '', params: string[] = []) =>
    (
      await db.query<{ id: string }>(
        `SELECT id FROM ai_chats WHERE deleted_at IS NULL${where ? ` AND ${where}` : ''}`,
        params,
      )
    ).map((r) => r.id);

  return {
    async list() {
      const rows = await db.query<ChatRow>(
        'SELECT * FROM ai_chats WHERE deleted_at IS NULL ORDER BY updated_at DESC, id DESC',
      );
      return rows.map(toChat);
    },

    async get(id) {
      const c = await chat(id);
      if (!c) return null;
      const [messages, excerpts] = await Promise.all([
        db.query<MessageRow>(
          'SELECT * FROM ai_messages WHERE chat_id = ? AND deleted_at IS NULL ORDER BY seq',
          [id],
        ),
        // Cleared excerpts are listed too, as "no longer available" (design §2.1).
        db.query<ExcerptRow>(
          `SELECT x.message_id, x.n, x.entry_id, x.entry_date, x.title, x.text, x.deleted_at
           FROM ai_message_excerpts x JOIN ai_messages m ON m.id = x.message_id
           WHERE m.chat_id = ? AND m.deleted_at IS NULL ORDER BY x.n`,
          [id],
        ),
      ]);
      const byMessage = new Map<string, AiExcerpt[]>();
      for (const x of excerpts) {
        const list = byMessage.get(x.message_id) ?? [];
        list.push({
          n: x.n,
          entryId: x.entry_id,
          entryDate: x.entry_date,
          title: u(x.title),
          text: x.text,
          available: x.deleted_at === null,
        });
        byMessage.set(x.message_id, list);
      }
      return { chat: toChat(c), messages: messages.map((m) => toMessage(m, byMessage.get(m.id) ?? [])) };
    },

    async create(title) {
      const t = checkTitle(title);
      const id = newId();
      const now = ctx.now();
      await db.execute('INSERT INTO ai_chats (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)', [
        id,
        t,
        now,
        now,
      ]);
      return { id, title: t, createdAt: now, updatedAt: now };
    },

    async rename(id, title) {
      await requireChat(id);
      // Renaming isn't using the chat: updated_at (which cleanup goes by) stays.
      await db.execute('UPDATE ai_chats SET title = ? WHERE id = ? AND deleted_at IS NULL', [
        checkTitle(title),
        id,
      ]);
    },

    async addMessage(chatId, msg) {
      await requireChat(chatId);
      const id = newId();
      const now = ctx.now();
      await db.transaction([
        {
          sql: `INSERT INTO ai_messages (id, chat_id, seq, role, kind, content, status, options, created_at, updated_at)
                SELECT ?, ?, coalesce(max(seq), 0) + 1, ?, ?, ?, ?, ?, ?, ? FROM ai_messages WHERE chat_id = ?`,
          params: [
            id,
            chatId,
            msg.role,
            msg.kind ?? 'text',
            msg.content,
            msg.status ?? 'done',
            msg.options?.length ? JSON.stringify(msg.options) : null,
            now,
            now,
            chatId,
          ],
        },
        { sql: 'UPDATE ai_chats SET updated_at = ? WHERE id = ?', params: [now, chatId] },
      ]);
      const row = (await db.query<MessageRow>('SELECT * FROM ai_messages WHERE id = ?', [id]))[0]!;
      return toMessage(row, []);
    },

    async finishMessage(id, patch) {
      const rows = await db.query<{ chat_id: string }>(
        'SELECT chat_id FROM ai_messages WHERE id = ? AND deleted_at IS NULL',
        [id],
      );
      // The chat was removed while the answer was being written: nothing to save.
      if (!rows[0]) return;
      const now = ctx.now();
      await db.transaction([
        {
          sql: `UPDATE ai_messages SET content = ?, status = ?, sources = ?, route = ?, model = ?, updated_at = ?
                WHERE id = ?`,
          params: [
            patch.content,
            patch.status,
            patch.sources?.length ? JSON.stringify(patch.sources) : null,
            patch.route === undefined ? null : JSON.stringify(patch.route),
            n(patch.model),
            now,
            id,
          ],
        },
        // An entry deleted or kept from the companion while the answer was written gets no
        // excerpt row (design §2.3).
        ...(patch.excerpts ?? []).map((x): SqlStatement => ({
          sql: `INSERT INTO ai_message_excerpts
                    (id, message_id, entry_id, n, entry_date, title, text, created_at, updated_at)
                  SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
                  WHERE EXISTS (SELECT 1 FROM journal_entries
                                WHERE id = ? AND deleted_at IS NULL AND keep_from_ai = 0)`,
          params: [newId(), id, x.entryId, x.n, x.entryDate, n(x.title), x.text, now, now, x.entryId],
        })),
        { sql: 'UPDATE ai_chats SET updated_at = ? WHERE id = ?', params: [now, rows[0].chat_id] },
      ]);
    },

    async remove(id) {
      await removeChats(await liveChatIds('id = ?', [id]));
    },

    async removeAll() {
      await removeChats(await liveChatIds());
    },

    async removeOlderThan(before) {
      const ids = await liveChatIds('updated_at < ?', [before]);
      await removeChats(ids);
      return ids.length;
    },
  };
}
