import { sourceById } from '../config/sources';
import { tagById, type TagRule } from '../config/tags';
import { formatDayLong, formatDayShort, londonDay } from './dates';
import { dayHref, href, tagHref, updateHref, updatesHref } from './paths';
import type { NewsData, StoryGroup, StoryView } from './query';
import { truncate } from './text';
import type { GoogleIncident } from './types';
import { fullUpdateName, rolloutOf } from './updates';
import { httpUrl } from './url';

export const SITE_URL = 'https://seo-news.mikehiggins.me.uk/';
const PERSON_ID = `${SITE_URL}#person`;
const WEBSITE_ID = `${SITE_URL}#website`;

export interface BreadcrumbItem {
  name: string;
  url: string;
}

const abs = (path: string, site?: URL) => new URL(path, site ?? SITE_URL).toString();

function publisherSchema(sourceId: string, sourceName: string) {
  const src = sourceById(sourceId);
  return {
    '@type': 'Organization',
    name: sourceName,
    ...(src?.homepage ? { url: src.homepage } : {}),
  };
}

/** Schema.org NewsArticle representation of a linked story card. */
export function storyArticleSchema(story: StoryView, site?: URL) {
  const discussionUrl = httpUrl(story.extra.discussionUrl);
  const about = story.tags
    .map((id) => tagById(id))
    .filter((t): t is TagRule => Boolean(t))
    .map((t) => ({
      '@type': 'Thing',
      name: t.label,
      url: abs(tagHref(t.id), site),
    }));

  return {
    '@type': 'NewsArticle',
    headline: story.title,
    url: story.url,
    datePublished: story.publishedAt,
    publisher: publisherSchema(story.sourceId, story.sourceName),
    ...(story.summary ? { description: story.summary } : {}),
    ...(about.length ? { about } : {}),
    ...(discussionUrl ? { discussionUrl } : {}),
  };
}

/** Schema.org Event representation of a Google Search Status Dashboard incident. */
export function incidentEventSchema(incident: GoogleIncident, opts: { pageUrl?: string; description?: string; site?: URL } = {}) {
  const { startAt, startTimeKnown } = rolloutOf(incident);
  return {
    '@type': 'Event',
    ...(opts.pageUrl ? { '@id': `${opts.pageUrl}#event` } : {}),
    name: fullUpdateName(incident),
    ...(opts.description ? { description: opts.description } : {}),
    url: opts.pageUrl ?? incident.uri,
    ...(opts.pageUrl ? { sameAs: incident.uri } : {}),
    ...(startAt ? { startDate: startTimeKnown ? startAt : londonDay(startAt) } : {}),
    ...(incident.endAt ? { endDate: incident.endAt } : {}),
    organizer: {
      '@type': 'Organization',
      name: 'Google',
      url: 'https://status.search.google.com/',
    },
  };
}

/** Schema.org ItemList wrapping NewsArticle cards. */
export function storyItemListSchema(stories: StoryView[], site?: URL, limit = 50) {
  const items = stories.slice(0, limit);
  return {
    '@type': 'ItemList',
    itemListOrder: 'https://schema.org/ItemListOrderDescending',
    numberOfItems: stories.length,
    itemListElement: items.map((s, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      item: storyArticleSchema(s, site),
    })),
  };
}

/** Schema.org BreadcrumbList for hierarchical navigation. */
export function breadcrumbSchema(items: BreadcrumbItem[], pageUrl: string) {
  return {
    '@type': 'BreadcrumbList',
    '@id': `${pageUrl}#breadcrumb`,
    itemListElement: items.map((item, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

/** Site-wide Person + WebSite nodes included in every page's @graph. */
export function siteGraphNodes(opts: { site?: URL; logoUrl: string }) {
  const siteStr = (opts.site ?? new URL(SITE_URL)).toString();
  return [
    {
      '@type': 'Person',
      '@id': PERSON_ID,
      name: 'Mike Higgins',
      url: 'https://mikehiggins.me.uk/',
      image: opts.logoUrl,
      sameAs: ['https://github.com/alaric-visi'],
    },
    {
      '@type': 'WebSite',
      '@id': WEBSITE_ID,
      name: 'SEO News',
      alternateName: 'Every day in SEO, on one calendar',
      description: 'Automated daily aggregator and archive for Google Search, Bing and search engine optimisation news.',
      url: siteStr,
      inLanguage: 'en-GB',
      image: opts.logoUrl,
      publisher: { '@id': PERSON_ID },
    },
  ];
}

/** Wraps page nodes and site identity nodes into one unified JSON-LD @graph. */
export function buildSchemaGraph(opts: {
  site?: URL;
  logoUrl: string;
  ogImage: string;
  pageNodes: Record<string, unknown>[];
}) {
  const imageNode = {
    '@type': 'ImageObject',
    url: opts.ogImage,
    width: 1200,
    height: 630,
  };
  const enriched = opts.pageNodes.map((node) =>
    node['@type'] === 'CollectionPage' || node['@type'] === 'WebPage'
      ? { ...node, primaryImageOfPage: imageNode, image: opts.ogImage }
      : node,
  );
  return {
    '@context': 'https://schema.org',
    '@graph': [...siteGraphNodes({ site: opts.site, logoUrl: opts.logoUrl }), ...enriched],
  };
}

/** Page nodes for the home page and daily edition pages. */
export function dayPageGraph(opts: {
  name: string;
  description: string;
  url: string;
  day: string;
  stories: StoryView[];
  abstract?: string;
  breadcrumbs: BreadcrumbItem[];
  incidents?: GoogleIncident[];
  site?: URL;
}): Record<string, unknown>[] {
  const mentions = (opts.incidents ?? []).map((i) =>
    incidentEventSchema(i, {
      pageUrl: undefined,
      site: opts.site,
    }),
  );

  return [
    {
      '@type': 'CollectionPage',
      '@id': `${opts.url}#webpage`,
      name: opts.name,
      description: opts.description,
      ...(opts.abstract ? { abstract: opts.abstract } : {}),
      url: opts.url,
      inLanguage: 'en-GB',
      datePublished: opts.day,
      dateModified: opts.stories[0]?.publishedAt ?? opts.day,
      isPartOf: { '@id': WEBSITE_ID },
      author: { '@id': PERSON_ID },
      publisher: { '@id': PERSON_ID },
      breadcrumb: { '@id': `${opts.url}#breadcrumb` },
      mainEntity: storyItemListSchema(opts.stories, opts.site),
      ...(mentions.length ? { mentions } : {}),
    },
    breadcrumbSchema(opts.breadcrumbs, opts.url),
  ];
}

/** Page nodes for /archive/ listing daily edition WebPages. */
export function archivePageGraph(opts: {
  name: string;
  description: string;
  url: string;
  data: NewsData;
  site?: URL;
}): Record<string, unknown>[] {
  const days = opts.data.days.slice(0, 60);
  const breadcrumbs: BreadcrumbItem[] = [
    { name: 'SEO News', url: abs(href(), opts.site) },
    { name: 'Archive', url: opts.url },
  ];

  return [
    {
      '@type': 'CollectionPage',
      '@id': `${opts.url}#webpage`,
      name: opts.name,
      description: opts.description,
      url: opts.url,
      inLanguage: 'en-GB',
      dateModified: opts.data.days[0],
      isPartOf: { '@id': WEBSITE_ID },
      author: { '@id': PERSON_ID },
      publisher: { '@id': PERSON_ID },
      breadcrumb: { '@id': `${opts.url}#breadcrumb` },
      mainEntity: {
        '@type': 'ItemList',
        itemListOrder: 'https://schema.org/ItemListOrderDescending',
        numberOfItems: opts.data.days.length,
        itemListElement: days.map((d, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          item: {
            '@type': 'WebPage',
            name: `SEO News: ${formatDayLong(d)}`,
            url: abs(dayHref(d, opts.data.daySlugs), opts.site),
            datePublished: d,
          },
        })),
      },
    },
    breadcrumbSchema(breadcrumbs, opts.url),
  ];
}

/**
 * JSON for a <script> element. Headlines and summaries come from outside, and JSON.stringify
 * leaves "</script>" as it is, which would end the element early and run what follows.
 */
export const scriptJson = (value: unknown): string => JSON.stringify(value).replace(/</g, '\\u003c');

/** Page nodes for a stand-alone page one level below the home page. */
export function simplePageGraph(opts: { name: string; description: string; url: string; site?: URL }): Record<string, unknown>[] {
  return [
    {
      '@type': 'WebPage',
      '@id': `${opts.url}#webpage`,
      name: opts.name,
      description: opts.description,
      url: opts.url,
      inLanguage: 'en-GB',
      isPartOf: { '@id': WEBSITE_ID },
      author: { '@id': PERSON_ID },
      publisher: { '@id': PERSON_ID },
      breadcrumb: { '@id': `${opts.url}#breadcrumb` },
    },
    breadcrumbSchema([{ name: 'SEO News', url: abs(href(), opts.site) }, { name: opts.name, url: opts.url }], opts.url),
  ];
}

/** Page nodes for /tag/[tag]/ topic pages. */
export function tagPageGraph(opts: {
  rule: TagRule;
  description: string;
  url: string;
  stories: StoryView[];
  site?: URL;
}): Record<string, unknown>[] {
  const breadcrumbs: BreadcrumbItem[] = [
    { name: 'SEO News', url: abs(href(), opts.site) },
    { name: opts.rule.label, url: opts.url },
  ];

  return [
    {
      '@type': 'CollectionPage',
      '@id': `${opts.url}#webpage`,
      name: `${opts.rule.label} news`,
      description: opts.description,
      url: opts.url,
      inLanguage: 'en-GB',
      ...(opts.stories[0]?.publishedAt ? { dateModified: opts.stories[0].publishedAt } : {}),
      isPartOf: { '@id': WEBSITE_ID },
      author: { '@id': PERSON_ID },
      publisher: { '@id': PERSON_ID },
      breadcrumb: { '@id': `${opts.url}#breadcrumb` },
      about: {
        '@type': 'Thing',
        name: opts.rule.label,
        description: opts.rule.intro,
        url: opts.url,
      },
      mainEntity: storyItemListSchema(opts.stories, opts.site),
    },
    breadcrumbSchema(breadcrumbs, opts.url),
  ];
}

/** Page nodes for /updates/[slug]/ Google Search update hubs. */
export function updatePageGraph(opts: {
  incident: GoogleIncident;
  fullName: string;
  description: string;
  url: string;
  stories: StoryView[];
  site?: URL;
}): Record<string, unknown>[] {
  const breadcrumbs: BreadcrumbItem[] = [
    { name: 'SEO News', url: abs(href(), opts.site) },
    { name: 'Google updates', url: abs(updatesHref(), opts.site) },
    { name: opts.fullName, url: opts.url },
  ];

  const eventNode = {
    ...incidentEventSchema(opts.incident, {
      pageUrl: opts.url,
      description: opts.description,
      site: opts.site,
    }),
    ...(opts.stories.length ? { subjectOf: storyItemListSchema(opts.stories, opts.site) } : {}),
  };

  return [
    {
      '@type': 'CollectionPage',
      '@id': `${opts.url}#webpage`,
      name: opts.fullName,
      description: opts.description,
      url: opts.url,
      inLanguage: 'en-GB',
      datePublished: londonDay(opts.incident.beginAt),
      dateModified: opts.incident.modifiedAt ?? opts.incident.endAt ?? opts.incident.beginAt,
      isPartOf: { '@id': WEBSITE_ID },
      author: { '@id': PERSON_ID },
      publisher: { '@id': PERSON_ID },
      breadcrumb: { '@id': `${opts.url}#breadcrumb` },
      about: { '@id': `${opts.url}#event` },
      mainEntity: { '@id': `${opts.url}#event` },
    },
    eventNode,
    breadcrumbSchema(breadcrumbs, opts.url),
  ];
}

/** Helper to map active incidents with their canonical /updates/<slug>/ URLs for home/day pages. */
export function incidentRefsForGraph(data: NewsData, incidents: GoogleIncident[], site?: URL) {
  return incidents.map((i) => ({
    ...i,
    uri: abs(updateHref(data.incidentSlugs.get(i.id)!), site),
  }));
}

/** Primary editorial heading (<h1>) for a daily edition page. */
export function dayHeading(day: string, groups: StoryGroup[]): string {
  const lead = groups[0]?.lead;
  if (!lead) return `SEO News for ${formatDayLong(day)}`;
  return lead.title;
}

/** Keyword-rich <title> tag for a daily edition page, built from its lead story groups. */
export function dayTitle(day: string, groups: StoryGroup[]): string {
  const lead1 = groups[0]?.lead.title;
  if (!lead1) return `SEO News for ${formatDayLong(day)} | Mike Higgins`;
  const shortDate = `${formatDayShort(day)} ${day.slice(0, 4)}`;
  const lead2 = groups[1]?.lead.title;
  if (lead2 && lead1.length + lead2.length + 3 <= 68) {
    return `${lead1} & ${lead2}: SEO News (${shortDate}) | Mike Higgins`;
  }
  return `${truncate(lead1, 68)}: SEO News (${shortDate}) | Mike Higgins`;
}

/** Meta description for a day page, built from its top story. */
export function dayDescription(day: string, stories: StoryView[], lead?: StoryView): string {
  const base = `SEO news for ${formatDayLong(day)}: ${stories.length} ${stories.length === 1 ? 'story' : 'stories'} from Google and the search industry`;
  const text = lead ? `${base}, including "${lead.title}".` : `${base}.`;
  return text.length > 300 ? `${text.slice(0, 297)}…` : text;
}
