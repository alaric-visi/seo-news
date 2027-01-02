import type { APIRoute, GetStaticPaths } from 'astro';
import { SOURCES } from '../../config/sources';
import { tagById } from '../../config/tags';
import { daysBetween, formatDayLong, formatDayShort, londonDay } from '../../lib/dates';
import { renderOgImage, type OgContent } from '../../lib/og';
import { fullUpdateName, rolloutOf } from '../../lib/updates';
import { activeTags, groupsForDay, loadNews, openIncidents, storiesForIncident, type NewsData } from '../../lib/query';

/** One Open Graph image per page: /og/home.png, /og/archive.png, /og/2026-11-10.png, /og/tag/core-update.png, /og/updates/november-2026-core-update.png */
export const getStaticPaths = (async () => {
  const data = await loadNews();
  return [
    { params: { slug: 'home' } },
    { params: { slug: 'archive' } },
    { params: { slug: 'updates' } },
    { params: { slug: 'docs-changes' } },
    { params: { slug: 'search' } },
    ...data.days.map((d) => ({ params: { slug: d } })),
    ...activeTags(data).map((t) => ({ params: { slug: `tag/${t.id}` } })),
    ...[...data.incidentBySlug.keys()].map((s) => ({ params: { slug: `updates/${s}` } })),
  ];
}) satisfies GetStaticPaths;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function contentFor(slug: string, data: NewsData): OgContent {
  const rolling = openIncidents(data).filter((i) => i.serviceName === 'Ranking');
  const sourceCount = SOURCES.filter((s) => s.enabled).length;

  if (slug === 'home') {
    return {
      kicker: 'Every day in SEO, on one calendar',
      title: "Google's announcements, algorithm updates and the industry's coverage, every day",
      pills: [...rolling.slice(0, 1).map((i) => `${i.title} rolling out`), `${sourceCount} sources`, 'Updated daily'],
      highlightFirstPill: rolling.length > 0,
    };
  }
  if (slug === 'archive') {
    return {
      kicker: 'Archive',
      title: 'Every day in SEO, on one calendar',
      subtitle: `${data.stories.length} stories across ${data.days.length} days, from Google, Bing and the search industry.`,
      pills: [plural(data.days.length, 'day'), `${sourceCount} sources`],
    };
  }
  if (slug === 'updates') {
    return {
      kicker: 'Google updates',
      title: 'Every Google update, with dates you can use',
      subtitle: 'Start and end dates, overlapping rollouts, and CSV, calendar and JSON exports.',
      pills: [...rolling.slice(0, 1).map((i) => `${i.title} rolling out`), plural(data.incidents.length, 'entry', 'entries')],
      highlightFirstPill: rolling.length > 0,
    };
  }
  if (slug === 'docs-changes') {
    return {
      kicker: 'Google documentation',
      title: "What changed in Google's docs",
      subtitle: 'The exact wording before and after, checked daily.',
      pills: ['Before and after', 'Checked daily'],
    };
  }
  if (slug === 'search') {
    return {
      kicker: 'Search',
      title: 'Search every SEO News story',
      subtitle: 'Filter by topic, source type, impact and date.',
      pills: [plural(data.stories.length, 'story', 'stories'), `${sourceCount} sources`],
    };
  }
  if (slug.startsWith('tag/')) {
    const rule = tagById(slug.slice(4))!;
    return {
      kicker: 'Topic',
      title: `${rule.label} news`,
      subtitle: rule.intro,
      pills: [plural(data.tagCounts.get(rule.id) ?? 0, 'story', 'stories')],
    };
  }
  if (slug.startsWith('updates/')) {
    const incident = data.incidentBySlug.get(slug.slice(8))!;
    const stories = storiesForIncident(data, incident);
    const { phase, startAt } = rolloutOf(incident);
    const start = londonDay(startAt ?? incident.beginAt);
    const end = incident.endAt ? londonDay(incident.endAt) : null;
    const isOpen = phase === 'active';
    const days = daysBetween(start, end ?? data.today) + 1;
    const fullName = fullUpdateName(incident);
    if (phase === 'announced') {
      return {
        kicker: 'Google Ranking update',
        title: fullName,
        subtitle: `Announced ${formatDayLong(start)}, not rolling out yet.`,
        pills: ['Announced', plural(stories.length, 'story', 'stories')],
      };
    }
    return {
      kicker: `Google ${incident.serviceName ?? 'Search'} update`,
      title: fullName,
      subtitle: isOpen
        ? `Rolling out since ${formatDayLong(start)} · official status timeline and industry coverage.`
        : `Rolled out ${formatDayShort(start)} to ${formatDayShort(end!)} (${plural(days, 'day')}) · official timeline and coverage.`,
      pills: [isOpen ? `Rolling out · day ${days}` : `Completed · ${plural(days, 'day')}`, plural(stories.length, 'story', 'stories')],
      highlightFirstPill: isOpen,
    };
  }

  // A day: lead with its top story.
  const stories = data.byDay.get(slug) ?? [];
  const [top] = groupsForDay(data, slug);
  const official = stories.filter((s) => s.sourceCategory === 'official').length;
  const sources = new Set(stories.map((s) => s.sourceId)).size;
  return {
    kicker: formatDayLong(slug),
    title: top?.lead.title ?? 'SEO News',
    subtitle: stories.length > 1 ? `Plus ${plural(stories.length - 1, 'more story', 'more stories')} from Google, Bing and the search industry.` : undefined,
    pills: [plural(stories.length, 'story', 'stories'), plural(sources, 'source'), ...(official ? [`${official} official`] : [])],
  };
}

export const GET: APIRoute = async ({ params }) => {
  const data = await loadNews();
  const png = await renderOgImage(contentFor(params.slug!, data));
  return new Response(new Uint8Array(png), { headers: { 'Content-Type': 'image/png' } });
};
