import { clusterStories } from './cluster';
import { slugify } from './text';
import type { Story } from './types';

/**
 * Until this moment a day's address followed its lead story and could move. Days already
 * published keep the address they had then; later days keep the one they were first given.
 * Never change this date: it would move every older page.
 */
export const DAY_URLS_FROZEN_AT = Date.parse('2027-01-02T04:00:00Z');

export interface DayAddress {
  /** YYYY-MM-DD-<lead-story-slug>, fixed once the day is first published. */
  slug: string;
  /** Other addresses the day has had, to redirect to `slug`. */
  former: string[];
}

const isOfficial = (s: Story) => Number(s.sourceCategory === 'official');

/**
 * The address for one edition of a day: official first, then most covered, then latest.
 * Separate from the ranking readers see (src/lib/impact.ts), and it only looks at the
 * edition's own stories, so neither new rules nor later stories can move a page.
 */
function editionSlug(day: string, stories: Story[]): string {
  const clusterOf = clusterStories(stories);
  const groups = new Map<string, Story[]>();
  for (const s of stories) {
    const key = clusterOf.get(s.id) ?? `single:${s.id}`;
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  const [top] = [...groups.values()]
    .map((members) => {
      const [lead] = [...members].sort((a, b) => isOfficial(b) - isOfficial(a) || a.publishedAt.localeCompare(b.publishedAt));
      return { lead, size: members.length };
    })
    .sort((a, b) => isOfficial(b.lead) - isOfficial(a.lead) || b.size - a.size || b.lead.publishedAt.localeCompare(a.lead.publishedAt));
  const tail = slugify(top.lead.title, 7, 56);
  return tail ? `${day}-${tail}` : day;
}

/**
 * A day's permanent address. Each fetch stamps its stories with one firstSeenAt, so the
 * stories alone say what every past edition contained; nothing extra has to be stored.
 */
export function dayAddress(day: string, stories: Story[]): DayAddress {
  const seenAt = (s: Story) => Date.parse(s.firstSeenAt);
  const editions = [...new Set(stories.map(seenAt))].sort((a, b) => a - b);
  const slugAt = (time: number) => editionSlug(day, stories.filter((s) => seenAt(s) <= time));

  const slug = slugAt(Math.max(editions[0], DAY_URLS_FROZEN_AT));
  const former = new Set(editions.map(slugAt));
  former.delete(slug);
  // The bare date always redirects already (see astro.config.mjs).
  former.delete(day);
  return { slug, former: [...former] };
}
