import type { SqlDriver } from '../driver';
import { createContext } from './context';
import { createAccountRepository } from './repositories/accounts';
import { createAiChatRepository } from './repositories/aiChats';
import { createBudgetRepository } from './repositories/budgets';
import { createCategoryRepository } from './repositories/categories';
import { createDutyRepository } from './repositories/duties';
import { createGoalRepository } from './repositories/goals';
import { createHabitEntryRepository } from './repositories/entries';
import { createHabitRepository } from './repositories/habits';
import { createJournalChunkRepository } from './repositories/journalChunks';
import { createJournalRepository } from './repositories/journal';
import { createLifeEventRepository } from './repositories/lifeEvents';
import { createMoneyCategoryRepository } from './repositories/moneyCategories';
import { createRecurringItemRepository } from './repositories/recurringItems';
import { createSearchRepository } from './repositories/search';
import { createSettingsRepository } from './repositories/settings';
import { createTagRepository } from './repositories/tags';
import { createTransactionRepository } from './repositories/transactions';
import { exportAll } from './transfer/export';
import { applyImport, planImport } from './transfer/import';
import type { Repositories } from '@/domain/repositories';
import { systemClock, type Clock } from '@/domain/services/clock';

export { migrate, MIGRATIONS, LATEST_SCHEMA_VERSION, DatabaseTooNewError } from './migrate';
export { backfillGoalProgress } from './backfill';

/** Builds every repository over one driver (design §5.2). */
export function createRepositories(driver: SqlDriver, clock: Clock = systemClock): Repositories {
  const ctx = createContext(driver, clock);
  const habits = createHabitRepository(ctx);
  const settings = createSettingsRepository(ctx);
  return {
    categories: createCategoryRepository(ctx),
    tags: createTagRepository(ctx),
    habits,
    entries: createHabitEntryRepository(ctx, habits),
    journal: createJournalRepository(ctx),
    goals: createGoalRepository(ctx),
    events: createLifeEventRepository(ctx),
    search: createSearchRepository(ctx),
    settings,
    transfer: {
      exportAll: ({ appVersion }) => exportAll(ctx, settings, appVersion),
      plan: (file, mode) => planImport(ctx, file, mode),
      apply: (plan) => applyImport(ctx, plan),
    },
    duties: createDutyRepository(ctx),
    accounts: createAccountRepository(ctx),
    moneyCategories: createMoneyCategoryRepository(ctx),
    recurringItems: createRecurringItemRepository(ctx),
    transactions: createTransactionRepository(ctx),
    budgets: createBudgetRepository(ctx),
    aiChats: createAiChatRepository(ctx),
    journalChunks: createJournalChunkRepository(ctx),
  };
}
