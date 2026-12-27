import type { AiChatRepository } from '@/domain/repositories';
import type { Settings } from '@/domain/types';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * AI-8: at startup, removes chats last used more than `ai.chats_keep_days` ago (0 = keep
 * them). Returns how many were removed.
 */
export async function cleanUpOldChats(
  chats: Pick<AiChatRepository, 'removeOlderThan'>,
  settings: Pick<Settings, 'ai.chats_keep_days'>,
  now: Date,
): Promise<number> {
  const days = settings['ai.chats_keep_days'];
  if (!days) return 0;
  return chats.removeOlderThan(new Date(now.getTime() - days * DAY_MS).toISOString());
}
