import type { APIRoute } from 'astro';
import { CATEGORY_LABELS } from '../config/sources';
import { IMPACT_LABELS } from '../config/impact';
import { tagById } from '../config/tags';
import { dayHref } from '../lib/paths';
import { loadNews } from '../lib/query';

/**
 * One search record per story. The search-index step in astro.config.mjs turns this file
 * into the Pagefind index and deletes it, so it is never published.
 */
export const GET: APIRoute = async () => {
  const data = await loadNews();
  const records = data.stories.map((s) => ({
    url: `${dayHref(s.day, data.daySlugs)}#s-${s.id}`,
    language: 'en',
    content: [s.title, s.summary, s.sourceName, ...s.tags.map((t) => tagById(t)?.label)].filter(Boolean).join('. '),
    meta: {
      title: s.title,
      summary: s.summary ?? '',
      source: s.sourceName,
      type: CATEGORY_LABELS[s.sourceCategory],
      impact: s.impact.level,
      impactLabel: IMPACT_LABELS[s.impact.level],
      day: s.day,
      link: s.url,
    },
    filters: { topic: s.tags, type: [s.sourceCategory], impact: [s.impact.level], source: [s.sourceId], day: [s.day] },
    sort: { date: s.publishedAt },
  }));
  return new Response(JSON.stringify(records), { headers: { 'Content-Type': 'application/json' } });
};
