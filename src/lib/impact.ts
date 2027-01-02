import { CONSUMER_SOURCES, IMPACT_RULES, ROUNDUP_PATTERNS, SEARCH_AUTHORITY_SOURCES, SEASONAL_PATTERNS } from '../config/impact';
import type { ImpactLevel, Story } from './types';

export interface Impact {
  level: ImpactLevel;
  /** Why it got this level, in a few words, shown to readers. */
  reason: string;
  score: number;
  /** Recaps, doodles, seasonal posts: kept, but always last. */
  noise: boolean;
}

const LEVEL_SCORE: Record<ImpactLevel, number> = { act: 200, watch: 100, fyi: 0 };
const NOISE_SCORE = -100;
/** Nudges within a level; small enough that a source's standing never beats a higher level. */
const AUTHORITY_BONUS = 30;
const PRESS_BONUS = 10;
const CONSUMER_PENALTY = -20;
const OUTLET_BONUS = 12;
const MAX_OUTLET_BONUS = 48;
/** Each further story from a source already listed loses this much, so one outlet can't fill the top. */
const REPEAT_PENALTY = 14;

export const IMPACT_RANK: Record<ImpactLevel, number> = { act: 2, watch: 1, fyi: 0 };

type Scored = Pick<Story, 'title' | 'excerpt' | 'sourceId' | 'sourceCategory'>;

export function impactOf(story: Scored): Impact {
  const authority = SEARCH_AUTHORITY_SOURCES.includes(story.sourceId);
  const bonus = authority ? AUTHORITY_BONUS
    : CONSUMER_SOURCES.includes(story.sourceId) ? CONSUMER_PENALTY
    : story.sourceCategory === 'press' ? PRESS_BONUS : 0;

  const text = `${story.title}\n${story.excerpt ?? ''}`;
  const rule = IMPACT_RULES.find(
    (r) =>
      (!r.sources || r.sources.includes(story.sourceId)) &&
      (!r.title || r.title.test(story.title)) &&
      (!r.text || r.text.test(text)),
  );
  const level = rule?.level ?? 'fyi';

  // The Status Dashboard only ever carries real events, so its titles are never noise.
  const matches = (patterns: RegExp[]) => story.sourceId !== 'google-search-status' && patterns.some((re) => re.test(story.title));
  if (matches(ROUNDUP_PATTERNS) || (level === 'fyi' && matches(SEASONAL_PATTERNS))) {
    return { level: 'fyi', reason: 'Round-up or seasonal post', score: NOISE_SCORE + bonus, noise: true };
  }
  return { level, reason: rule?.reason ?? 'Background reading', score: LEVEL_SCORE[level] + bonus, noise: false };
}

interface RankableStory { id: string; sourceId: string; publishedAt: string; impact: Impact }
export interface RankableGroup { lead: RankableStory; others: RankableStory[] }

/** A group's own score: its lead's, plus a little for every other outlet that covered it. */
export function groupScore(g: RankableGroup): number {
  const outlets = new Set(g.others.map((s) => s.sourceId));
  outlets.delete(g.lead.sourceId);
  return g.lead.impact.score + Math.min(MAX_OUTLET_BONUS, outlets.size * OUTLET_BONUS);
}

/**
 * Orders a day's groups by impact, spreading sources out within each level: picks the best
 * remaining group each time, where a source already picked costs its next story some points.
 * Levels never mix: every "Act now" comes before every "Watch", and noise is always last.
 */
export function rankGroups<G extends RankableGroup>(groups: G[]): G[] {
  const tier = (g: G) => (g.lead.impact.noise ? -1 : IMPACT_RANK[g.lead.impact.level]);
  const rest = [...groups].sort(
    (a, b) => b.lead.publishedAt.localeCompare(a.lead.publishedAt) || a.lead.id.localeCompare(b.lead.id),
  );
  const out: G[] = [];
  const used = new Map<string, number>();
  while (rest.length) {
    let best = 0;
    let bestScore = -Infinity;
    rest.forEach((g, i) => {
      const s = tier(g) * 10_000 + groupScore(g) - REPEAT_PENALTY * (used.get(g.lead.sourceId) ?? 0);
      if (s > bestScore) { best = i; bestScore = s; }
    });
    const [g] = rest.splice(best, 1);
    used.set(g.lead.sourceId, (used.get(g.lead.sourceId) ?? 0) + 1);
    out.push(g);
  }
  return out;
}

/** No source leads more than this share of a day's main list… */
const MAX_SOURCE_SHARE = 0.25;
/** …but every source gets at least this many. */
const MIN_PER_SOURCE = 3;
/** "Watch" stories get more room than background reading before they fold. */
const WATCH_ALLOWANCE = 1.5;

/**
 * Splits a ranked day into the main list and a folded list, so one prolific outlet can't
 * crowd out the rest. Folded: round-ups and seasonal posts, and the lowest-ranked stories of
 * any source over its share. Nothing is dropped. "Act now" stories and stories that other
 * outlets covered always stay in the main list.
 */
export function balanceGroups<G extends RankableGroup>(ranked: G[]): { main: G[]; folded: G[] } {
  const cap = Math.max(MIN_PER_SOURCE, Math.floor(ranked.length * MAX_SOURCE_SHARE));
  const shown = new Map<string, number>();
  const main: G[] = [];
  const folded: G[] = [];
  for (const g of ranked) {
    const { level, noise } = g.lead.impact;
    const n = shown.get(g.lead.sourceId) ?? 0;
    const limit = level === 'act' || g.others.length ? Infinity : level === 'watch' ? Math.ceil(cap * WATCH_ALLOWANCE) : cap;
    if (noise || n >= limit) {
      folded.push(g);
      continue;
    }
    shown.set(g.lead.sourceId, n + 1);
    main.push(g);
  }
  // A day of nothing but round-ups still needs a list, and folding one story saves no space.
  return !main.length || folded.length < 2 ? { main: ranked, folded: [] } : { main, folded };
}
