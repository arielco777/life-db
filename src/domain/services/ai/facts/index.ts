import type { ResolvedQuestion } from '../resolve';
import { connectionFacts } from './connections';
import { goalFacts } from './goals';
import { habitFacts } from './habit';
import { moneyFacts } from './money';
import { periodFacts } from './period';
import { MAX_FACTS, type CompanionRepositories, type Fact, type FactContext } from './types';
import { whatChangedFacts } from './whatChanged';

export * from './types';

/**
 * The facts for a resolved question, most important first, at most {@link MAX_FACTS} (AI-11).
 * Journal questions have none: their sources are excerpts only (design §4.3). Nothing here
 * can read journal text: the repositories given leave the journal and search out (NFR-52).
 */
export async function buildFacts(
  repos: CompanionRepositories,
  q: ResolvedQuestion,
  ctx: FactContext,
): Promise<Fact[]> {
  const build = {
    habit: habitFacts,
    what_changed: whatChangedFacts,
    connections: connectionFacts,
    goals: goalFacts,
    money: moneyFacts,
    period: periodFacts,
    journal: null,
    none: null,
  }[q.type];
  return build ? (await build(repos, q, ctx)).slice(0, MAX_FACTS) : [];
}
