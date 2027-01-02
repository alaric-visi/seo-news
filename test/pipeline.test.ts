import { describe, expect, it } from 'vitest';
import type { SourceConfig } from '../src/config/sources';
import { clusterStories, eventKey } from '../src/lib/cluster';
import { addDays, londonDay, parseFeedDate } from '../src/lib/dates';
import { toStories } from '../src/lib/ingest';
import { dayAddress } from '../src/lib/dayUrls';
import { FeedParseError, parseFeed, parseGoogleStatus } from '../src/lib/parse';
import { tagsFor } from '../src/lib/tagging';
import { matchShortId, PROMPT_VERSION, ResponseSchema, sanitiseOutput, SUMMARY_MAX_CHARS, SYSTEM_PROMPT } from '../src/lib/llm/prompt';
import { cleanExcerpt, decodeEntities, plainText, slugify, truncate } from '../src/lib/text';
import { buildSchemaGraph, dayHeading, dayPageGraph, dayTitle, scriptJson, storyArticleSchema, updatePageGraph } from '../src/lib/seo';
import { docBlocks, docChange, docLinks, docPageUrl, changesForStory, toDocPage, wordDiff } from '../src/lib/docs';
import { balanceGroups, impactOf, rankGroups } from '../src/lib/impact';
import type { GoogleIncident, Story } from '../src/lib/types';
import { dailyRecords, overlapsFor, rankingUpdatesOn, rolloutOf, toCsv, toIcs, updateRecords } from '../src/lib/updates';
import { absoluteUrl, canonicalUrl, httpUrl } from '../src/lib/url';
import { ATOM, RDF, RSS_FEEDBURNER, RSS_SHARED_LINKS, STATUS_JSON } from './fixtures';

const NOW = new Date('2026-11-12T06:00:00Z');
const source = (over: Partial<SourceConfig> = {}): SourceConfig => ({
  id: 'test', name: 'Test', url: 'https://example.com/feed', homepage: 'https://example.com/',
  category: 'press', format: 'feed', enabled: true, ...over,
});

describe('parseFeed', () => {
  it('reads RSS, preferring feedburner:origLink and skipping items without a link', () => {
    const items = parseFeed(RSS_FEEDBURNER, 'https://feeds.example.com/x');
    expect(items).toHaveLength(1);
    expect(items[0].url).toBe('https://example.com/blog/2026/11/cdn?utm_source=feedburner&utm_medium=feed');
    expect(items[0].guid).toBe('2026-11-11-cdn');
    expect(items[0].publishedAt?.toISOString()).toBe('2026-11-11T10:00:00.000Z');
  });

  it('reads Atom, using the alternate link', () => {
    const [item] = parseFeed(ATOM, 'https://news.example.com/feed');
    expect(item.url).toBe('https://news.example.com/google-november-2026-core-update/123/');
    expect(item.title).toBe('Google Releases November 2026 Core Update');
  });

  it('reads RSS 1.0 / RDF with dc:date', () => {
    const [item] = parseFeed(RDF, 'https://rdf.example.com/');
    expect(item.url).toBe('https://rdf.example.com/post-1');
    expect(item.publishedAt?.toISOString()).toBe('2026-11-11T13:30:00.000Z');
  });

  it('rejects HTML and malformed documents', () => {
    expect(() => parseFeed('<!doctype html><html><body>403</body></html>', 'https://x.test/')).toThrow(FeedParseError);
    expect(() => parseFeed('<rss><channel><item><title>x</title></channel>', 'https://x.test/')).toThrow(FeedParseError);
    expect(() => parseFeed('<?xml version="1.0"?><opml></opml>', 'https://x.test/')).toThrow(/Unrecognised/);
  });
});

describe('parseGoogleStatus', () => {
  it('returns incidents and one story per incident, skipping invalid rows', () => {
    const { incidents, items } = parseGoogleStatus(STATUS_JSON, 'https://status.search.google.com/incidents.json');
    expect(incidents.map((i) => i.id)).toEqual(['INC1', 'INC2']);
    expect(incidents[0].uri).toBe('https://status.search.google.com/incidents/INC1');
    expect(incidents[0].endAt).toBeNull();
    expect(items[0].title).toBe('Google: November 2026 core update');
    expect(items[1].title).toBe('Google Search Serving incident: Serving was experiencing an issue');
  });

  it('rejects non-array JSON', () => {
    expect(() => parseGoogleStatus('{"a":1}', 'https://x.test/')).toThrow(FeedParseError);
  });
});

describe('toStories', () => {
  it('cleans titles and excerpts, sets the London day, and dedupes by canonical URL', () => {
    const items = parseFeed(RSS_FEEDBURNER, 'https://feeds.example.com/x');
    const stories = toStories([...items, ...items], source(), NOW);
    expect(stories).toHaveLength(1);
    expect(stories[0].title).toBe('Moving to a CDN – what to check');
    expect(stories[0].excerpt).toBe('A short summary of the post.');
    expect(stories[0].dedupeKey).toBe('https://example.com/blog/2026/11/cdn');
    expect(stories[0].day).toBe('2026-11-11');
  });

  it('dedupes by guid for feeds whose items share a URL', () => {
    const items = parseFeed(RSS_SHARED_LINKS, 'https://docs.example.com/');
    expect(toStories(items, source(), NOW)).toHaveLength(1);
    expect(toStories(items, source({ dedupeBy: 'guid' }), NOW).map((s) => s.dedupeKey)).toEqual([
      'test:2026-11-09-a',
      'test:2026-11-02-b',
    ]);
  });

  it('skips items older than the backfill window and clamps future dates to now', () => {
    const base = parseFeed(RDF, 'https://rdf.example.com/')[0];
    const old = { ...base, url: 'https://rdf.example.com/old', publishedAt: new Date('2026-01-01T00:00:00Z') };
    const future = { ...base, url: 'https://rdf.example.com/future', publishedAt: new Date('2027-01-01T00:00:00Z') };
    const stories = toStories([old, future], source({ backfillDays: 30 }), NOW);
    expect(stories.map((s) => s.url)).toEqual(['https://rdf.example.com/future']);
    expect(stories[0].publishedAt).toBe(NOW.toISOString());
  });

  it('filters broad feeds using includePatterns against title and excerpt', () => {
    const base = parseFeed(RDF, 'https://rdf.example.com/')[0];
    const matchTitle = { ...base, url: 'https://rdf.example.com/a', title: 'New Core Web Vitals INP guidance', description: 'Short note.' };
    const matchExcerpt = { ...base, url: 'https://rdf.example.com/b', title: 'Chrome 156 release', description: 'Includes Googlebot rendering changes.' };
    const offTopic = { ...base, url: 'https://rdf.example.com/c', title: 'Fashion Gift Guide 2026', description: 'Holiday shopping picks.' };
    const stories = toStories(
      [matchTitle, matchExcerpt, offTopic],
      source({ includePatterns: [/\b(core web vitals|googlebot)\b/i] }),
      NOW,
    );
    expect(stories.map((s) => s.url)).toEqual(['https://rdf.example.com/a', 'https://rdf.example.com/b']);
  });
});

describe('dates', () => {
  it('uses London time across midnight and BST', () => {
    expect(londonDay('2026-11-11T23:30:00Z')).toBe('2026-11-11'); // GMT
    expect(londonDay('2026-07-11T23:30:00Z')).toBe('2026-07-12'); // BST
  });
  it('parses US named zones', () => {
    expect(parseFeedDate('Wed, 11 Nov 2026 15:45:00 EST')?.toISOString()).toBe('2026-11-11T20:45:00.000Z');
  });
  it('adds days across months', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01');
  });
});

describe('text and URLs', () => {
  it('decodes double-encoded entities and strips tags', () => {
    expect(decodeEntities('It&amp;#8217;s')).toBe('It’s');
    expect(plainText('&lt;p&gt;Hi &amp;amp; bye&lt;/p&gt;')).toBe('Hi & bye');
  });
  it('strips "Read more" and "The post … appeared first" boilerplate', () => {
    expect(cleanExcerpt('Carmakers make up 15 of … Read more ›')).toBe('Carmakers make up 15 of…');
    expect(cleanExcerpt('Some text. The post X appeared first on Y.')).toBe('Some text.');
  });
  it('truncates on a word boundary', () => {
    expect(truncate('one two three four five', 14)).toBe('one two three…');
  });
  it('canonicalises URLs', () => {
    expect(canonicalUrl('http://WWW.Example.com/a/?utm_source=x&b=2&a=1#frag')).toBe('https://www.example.com/a?a=1&b=2');
    expect(canonicalUrl('mailto:x@example.com')).toBeNull();
  });
  it('slugifies headlines into descriptive keyword URL slugs', () => {
    expect(slugify('Google: November 2026 core update')).toBe('google-november-2026-core-update');
    expect(slugify('May 2026 core update')).toBe('may-2026-core-update');
    expect(slugify("Google's Search Console adds AI Overviews report")).toBe('google-search-console-adds-ai-overviews-report');
  });
  it('builds descriptive daily titles and headings from lead story groups', () => {
    const lead: any = { title: 'Google: November 2026 core update' };
    const second: any = { title: 'Bing Webmaster Tools update' };
    expect(dayHeading('2026-11-10', [{ lead, others: [], elsewhere: [] }])).toBe('Google: November 2026 core update');
    expect(dayTitle('2026-11-10', [{ lead, others: [], elsewhere: [] }, { lead: second, others: [], elsewhere: [] }]))
      .toBe('Google: November 2026 core update & Bing Webmaster Tools update: SEO News (10 Nov 2026) | Mike Higgins');
  });
  it('sanitises AI summary output and enforces v4 paragraph prompt settings', () => {
    expect(PROMPT_VERSION).toBe('v4');
    expect(SUMMARY_MAX_CHARS).toBeGreaterThanOrEqual(500);
    expect(SYSTEM_PROMPT).toContain('British English');
    expect(SYSTEM_PROMPT).toContain('Never use the em dash');
    expect(SYSTEM_PROMPT).toContain('Never use the Oxford comma');
    expect(sanitiseOutput('Google updated Search Console — affecting crawl stats — across properties.')).toBe(
      'Google updated Search Console, affecting crawl stats, across properties.',
    );
    expect(ResponseSchema.parse({ summaries: { s1: 'First summary.', '2': 'Second summary.' } }).summaries).toEqual(
      expect.arrayContaining([
        { id: 's1', summary: 'First summary.' },
        { id: '2', summary: 'Second summary.' },
      ]),
    );
    const wanted = new Set(['s1', 's2']);
    expect(matchShortId('S1', wanted)).toBe('s1');
    expect(matchShortId('2', wanted)).toBe('s2');
    expect(matchShortId('s9', wanted)).toBeNull();
  });
});

describe('tagging', () => {
  it('adds source tags and keyword tags in config order', () => {
    expect(tagsFor({ sourceId: 'google-search-status', title: 'Google: November 2026 core update', excerpt: null }))
      .toEqual(['google', 'core-update']);
    expect(tagsFor({ sourceId: 'test', title: 'ChatGPT and Perplexity referrals', excerpt: 'AI Overviews too' }))
      .toEqual(['ai-overviews', 'openai', 'perplexity']);
  });
});

describe('clustering', () => {
  const story = (id: string, sourceId: string, title: string, publishedAt: string): Story => ({
    id, sourceId, title, publishedAt, dedupeKey: id, url: `https://example.com/${id}`, sourceName: sourceId,
    sourceCategory: sourceId === 'google' ? 'official' : 'press', firstSeenAt: publishedAt,
    day: londonDay(publishedAt), excerpt: null, guid: null, extra: {},
  });

  it('builds event keys, inferring the year', () => {
    expect(eventKey('Google: November 2026 core update', '2026-11-10T00:00:00Z')?.key).toBe('2026-11:core update');
    expect(eventKey("Google's December core update is done", '2027-01-03T00:00:00Z')?.key).toBe('2026-12:core update');
    expect(eventKey('Nothing to see', '2026-11-10T00:00:00Z')).toBeNull();
  });

  it('groups coverage of one update, including type-only headlines, but not unrelated stories', () => {
    const stories = [
      story('a', 'google', 'Google: November 2026 core update', '2026-11-10T18:06:00Z'),
      story('b', 'sej', 'Google Releases November 2026 Core Update', '2026-11-10T19:02:00Z'),
      story('c', 'ser', 'Google Core Update Volatility Heats Up', '2026-11-12T10:00:00Z'),
      story('d', 'ser', 'Bing adds IndexNow reporting', '2026-11-11T10:00:00Z'),
      story('e', 'sej', 'Google March 2026 spam update finished', '2026-11-10T10:00:00Z'),
    ];
    const clusters = clusterStories(stories);
    expect(clusters.get('a')).toBe('event:2026-11:core update');
    expect(clusters.get('b')).toBe('event:2026-11:core update');
    expect(clusters.get('c')).toBe('event:2026-11:core update');
    expect(clusters.has('d')).toBe(false);
    expect(clusters.has('e')).toBe(false);
  });

  it('groups near-identical headlines from different sources within 48 hours', () => {
    const stories = [
      story('x', 'sej', 'Google Loses Legal Battle Against SerpApi Over Scraping', '2026-11-11T09:00:00Z'),
      story('y', 'ser', 'Google Loses Another Round In Legal Battle Against SerpApi Over Scraping', '2026-11-11T15:00:00Z'),
      story('z', 'ser', 'Google Ads Brand Lists Global Brand Library', '2026-11-11T15:00:00Z'),
    ];
    const clusters = clusterStories(stories);
    expect(clusters.get('x')).toBeDefined();
    expect(clusters.get('x')).toBe(clusters.get('y'));
    expect(clusters.has('z')).toBe(false);
  });
});

describe('schema.org framework', () => {
  it('builds a unified @graph with Person, WebSite, CollectionPage, BreadcrumbList and NewsArticle cards', () => {
    const storyView = {
      id: '1',
      dedupeKey: 'https://developers.google.com/search/blog/core',
      url: 'https://developers.google.com/search/blog/core',
      title: 'Google: November 2026 core update',
      sourceId: 'google-search-central',
      sourceName: 'Google Search Central Blog',
      sourceCategory: 'official' as const,
      publishedAt: '2026-11-10T18:06:00Z',
      firstSeenAt: '2026-11-10T18:10:00Z',
      day: '2026-11-10',
      excerpt: null,
      guid: null,
      extra: { discussionUrl: 'https://news.ycombinator.com/item?id=123' },
      tags: ['google', 'core-update'],
      summary: 'Google started rolling out the November 2026 core update. The rollout may take up to two weeks.',
      clusterId: 'event:2026-11:core update',
      impact: { level: 'act' as const, reason: 'Google Search Status Dashboard', score: 230, noise: false },
      docChanges: [],
    };

    const article = storyArticleSchema(storyView);
    expect(article['@type']).toBe('NewsArticle');
    expect(article.publisher).toEqual({
      '@type': 'Organization',
      name: 'Google Search Central Blog',
      url: 'https://developers.google.com/search/blog',
    });
    expect(article.discussionUrl).toBe('https://news.ycombinator.com/item?id=123');
    expect(article.about).toHaveLength(2);

    const pageUrl = 'https://seo-news.mikehiggins.me.uk/2026-11-10-google-november-2026-core-update/';
    const nodes = dayPageGraph({
      name: 'Google: November 2026 core update',
      description: 'Daily edition',
      url: pageUrl,
      day: '2026-11-10',
      stories: [storyView],
      abstract: 'Google released its November 2026 core update.',
      breadcrumbs: [
        { name: 'SEO News', url: 'https://seo-news.mikehiggins.me.uk/' },
        { name: 'Tuesday 10 November 2026', url: pageUrl },
      ],
    });
    const graph = buildSchemaGraph({
      logoUrl: 'https://seo-news.mikehiggins.me.uk/icon-512.png',
      ogImage: 'https://seo-news.mikehiggins.me.uk/og/2026-11-10.png',
      pageNodes: nodes,
    });

    const types = graph['@graph'].map((n: any) => n['@type']);
    expect(types).toEqual(['Person', 'WebSite', 'CollectionPage', 'BreadcrumbList']);
    const page: any = graph['@graph'][2];
    expect(page.primaryImageOfPage).toEqual({
      '@type': 'ImageObject',
      url: 'https://seo-news.mikehiggins.me.uk/og/2026-11-10.png',
      width: 1200,
      height: 630,
    });
    expect(page.mainEntity.itemListElement[0].item['@type']).toBe('NewsArticle');

    const updateNodes = updatePageGraph({
      incident: {
        id: 'INC1',
        title: 'November 2026 core update',
        serviceKey: 'ranking',
        serviceName: 'Ranking',
        beginAt: '2026-11-10T18:06:00Z',
        endAt: null,
        severity: 'high',
        statusImpact: 'SERVICE_INFORMATION',
        latestStatus: null,
        uri: 'https://status.search.google.com/incidents/INC1',
        updates: [],
        modifiedAt: '2026-11-10T18:06:00Z',
      },
      fullName: 'Google November 2026 core update',
      description: 'Rollout status and coverage.',
      url: 'https://seo-news.mikehiggins.me.uk/updates/november-2026-core-update/',
      stories: [storyView],
    });
    expect(updateNodes.map((n: any) => n['@type'])).toEqual(['CollectionPage', 'Event', 'BreadcrumbList']);
  });
});

describe('impact ranking', () => {
  const impact = (sourceId: string, title: string, sourceCategory: Story['sourceCategory'] = 'press', excerpt: string | null = null) =>
    impactOf({ sourceId, title, sourceCategory, excerpt });

  it('labels updates and policy changes "act", search changes "watch" and the rest "fyi"', () => {
    expect(impact('google-search-status', 'Google: January 2027 core update', 'official').level).toBe('act');
    expect(impact('semrush', 'Google completes December 2026 spam update', 'vendor').level).toBe('act');
    expect(impact('google-search-docs', 'Added an FAQ to the back button hijacking spam policy', 'official').level).toBe('act');
    expect(impact('search-engine-journal', 'Google Adds Home Service Booking & Quote Links To AI Mode').level).toBe('watch');
    expect(impact('search-engine-roundtable', 'Reports Of Spike In Google Business Profile Suspensions Over Christmas').level).toBe('watch');
    expect(impact('marie-haynes', 'Observations from the November 2026 Core Update', 'community').level).toBe('watch');
    expect(impact('google-keyword-search', 'Try the new Google Finance app on iOS for real-time market data', 'official').level).toBe('fyi');
    expect(impact('search-engine-journal', 'Google Ads Expands Account Pauses For Missing Certification').level).toBe('fyi');
  });

  it('marks recaps, doodles and seasonal posts as noise, but never the status dashboard', () => {
    for (const t of ['Daily Search Forum Recap: December 28, 2026', "Google New Year's Day 2027 Doodle", '6 ways to stick to your 2027 resolutions with Search']) {
      expect(impact('google-keyword-search', t, 'official')).toMatchObject({ level: 'fyi', noise: true });
    }
    expect(impact('google-search-status', 'Google: Christmas core update', 'official').noise).toBe(false);
  });

  const group = (id: string, sourceId: string, title: string, covered = 0) => ({
    lead: { id, sourceId, publishedAt: '2026-12-28T10:00:00Z', impact: impact(sourceId, title) },
    others: Array.from({ length: covered }, (_, i) => ({ id: `${id}-${i}`, sourceId: `outlet-${i}`, publishedAt: '2026-12-28T10:00:00Z', impact: impact('x', 'x') })),
  });

  it('never ranks a lower level above a higher one, and puts noise last', () => {
    const ids = rankGroups([
      group('noise', 'a', 'Daily recap'),
      group('fyi', 'b', 'Some opinion', 9),
      group('watch', 'c', 'Search Console adds a report'),
      group('act', 'd', 'Google completes December 2026 spam update'),
    ]).map((g) => g.lead.id);
    expect(ids).toEqual(['act', 'watch', 'fyi', 'noise']);
  });

  it('folds round-ups and the overflow of a prolific source, losing nothing', () => {
    const busy = Array.from({ length: 8 }, (_, i) => group(`busy${i}`, 'search-engine-roundtable', `Opinion ${i}`));
    const ranked = rankGroups([...busy, group('covered', 'search-engine-roundtable', 'Covered', 2), group('other', 'moz', 'Other'), group('noise', 'moz', 'Weekly recap')]);
    const { main, folded } = balanceGroups(ranked);
    expect(main.filter((g) => g.lead.id.startsWith('busy')).length).toBeLessThanOrEqual(3);
    expect(main.map((g) => g.lead.id)).toEqual(expect.arrayContaining(['covered', 'other']));
    expect(folded.map((g) => g.lead.id)).toContain('noise');
    expect(main.length + folded.length).toBe(ranked.length);
  });

  it('keeps a day of nothing but round-ups in the main list', () => {
    const ranked = rankGroups([group('a', 'x', 'Daily recap'), group('b', 'y', 'Weekly recap')]);
    expect(balanceGroups(ranked)).toEqual({ main: ranked, folded: [] });
  });
});

describe('Google update overlaps and exports', () => {
  const incident = (id: string, title: string, beginAt: string, endAt: string | null, updates: [string, string][] = [], serviceName = 'Ranking'): GoogleIncident => ({
    id, title, beginAt, endAt, serviceName, serviceKey: null, severity: null, statusImpact: null, latestStatus: null,
    uri: `https://status.search.google.com/incidents/${id}`, updates: updates.map(([when, text]) => ({ when, text, status: '' })), modifiedAt: null,
  });
  // Real dashboard entries: Google announced both core updates before releasing them.
  const dec = incident('dec', 'December 2026 core update', '2026-11-24T15:02:00+00:00', '2026-12-18T10:10:00+00:00', [
    ['2026-12-18T10:09:53+00:00', 'The rollout was complete as of December 18, 2026.'],
    ['2026-12-16T16:35:47+00:00', 'Released the December 2026 core update on December 2, 2026. This core update applies to all locations. The rollout may take up to 3 weeks to complete.'],
    ['2026-11-24T15:03:11+00:00', 'Preannounced the December 2026 core update, which focuses on multiple improvements.'],
  ]);
  const jan = incident('jan', 'January 2027 core update', '2026-12-16T18:00:00+00:00', null, [
    ['2026-12-16T22:51:05+00:00', 'Preannounced the January 2027 core update. This update is scheduled to be released in January 2027.'],
  ]);
  const spam = incident('spam', 'December 2026 spam update', '2026-12-08T08:29:00+00:00', '2026-12-09T12:45:00+00:00', [
    ['2026-12-08T08:29:34+00:00', 'Released the December 2026 spam update, which applies globally and to all languages.'],
  ]);
  const outage = incident('out', 'Serving issue', '2026-12-17T00:00:00+00:00', '2026-12-17T03:00:00+00:00', [], 'Serving');
  const all = [jan, outage, spam, dec];
  const now = new Date('2027-01-02T03:00:00Z');

  it('uses the release, not the announcement, as the start', () => {
    expect(rolloutOf(dec)).toMatchObject({ phase: 'complete', announcedAt: dec.beginAt, startAt: '2026-12-02T12:00:00.000Z', startTimeKnown: false });
    expect(rolloutOf(jan)).toMatchObject({ phase: 'announced', startAt: null });
    expect(rolloutOf(spam)).toMatchObject({ phase: 'complete', announcedAt: null, startAt: spam.beginAt, startTimeKnown: true });
    const released = { ...jan, updates: [...jan.updates, { when: '2027-01-12T17:00:00+00:00', text: 'Released the January 2027 core update. The rollout may take up to 3 weeks.', status: '' }] };
    expect(rolloutOf(released)).toMatchObject({ phase: 'active', startAt: '2027-01-12T17:00:00+00:00' });
  });

  it('finds updates that rolled out together, ignoring ones only announced', () => {
    expect(overlapsFor(dec, all, now).map((o) => [o.other.id, o.from, o.to, o.days])).toEqual([['spam', '2026-12-08', '2026-12-09', 2]]);
    expect(overlapsFor(jan, all, now)).toEqual([]);
    expect(overlapsFor(outage, all, now)).toEqual([]);
    expect(rankingUpdatesOn('2026-12-08', all, now).map((i) => i.id)).toEqual(['dec', 'spam']);
    expect(rankingUpdatesOn('2026-11-28', all, now)).toEqual([]);
  });

  it('does not count back-to-back updates as overlapping', () => {
    const next = incident('next', 'Next update', spam.endAt!, null);
    expect(overlapsFor(next, [spam, next], now)).toEqual([]);
  });

  const records = updateRecords(all, (i) => `https://example.com/${i.id}/`, now);

  it('exports Search Console (US Pacific) dates and one row per day', () => {
    expect(records.map((r) => [r.name, r.announced_date, r.start_date, r.end_date, r.status, r.days])).toEqual([
      ['Google December 2026 core update', '2026-11-24', '2026-12-02', '2026-12-18', 'complete', 17],
      ['Google December 2026 spam update', null, '2026-12-08', '2026-12-09', 'complete', 2],
      ['Google Serving issue', null, '2026-12-16', '2026-12-16', 'complete', 1],
      ['Google January 2027 core update', '2026-12-16', null, null, 'announced', null],
    ]);
    const daily = dailyRecords(records, now);
    expect(daily[0].date).toBe('2026-12-02');
    expect(daily.at(-1)).toEqual({ date: '2027-01-01', updates: [], overlap: false });
    expect(daily.filter((d) => d.overlap).map((d) => d.date)).toEqual(['2026-12-08', '2026-12-09']);
  });

  it('writes safe CSV', () => {
    expect(toCsv(['a', 'b'], [['x, "y"', -1], ['=HYPERLINK("x")', null]])).toBe('a,b\r\n"x, ""y""",-1\r\n"\'=HYPERLINK(""x"")",\r\n');
  });

  it('writes a valid calendar: exclusive end dates, short lines, stable ids', () => {
    const ics = toIcs(records, 'example.com', now);
    expect(ics).toContain('DTSTART;VALUE=DATE:20261202\r\nDTEND;VALUE=DATE:20261219');
    expect(ics).toContain('UID:jan@example.com');
    expect(ics).toContain('core update announced (not started)');
    expect(ics.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(4);
  });
});

describe('documentation changes', () => {
  const url = 'https://developers.google.com/search/docs/essentials/spam-policies';
  const page = (...body: string[]) => ['# Spam policies | Google Search Central', '', '# Spam policies', '', ...body].join('\n');
  const at = (md: string, day = '2026-12-09') => toDocPage(url, md, new Date(`${day}T06:00:00Z`))!;

  it('keeps only documentation links, without fragments', () => {
    expect(docLinks(`<a href="${url}#cloaking">a</a> <a href="/search/docs/appearance/favicon-in-search?hl=de">b</a> <a href="https://evil.test/search/docs/x">c</a> <a href="/search/blog/x">d</a>`))
      .toEqual([url, 'https://developers.google.com/search/docs/appearance/favicon-in-search']);
    expect(docPageUrl('javascript:alert(1)')).toBeNull();
  });

  it('splits Markdown into readable blocks, ignoring wrapping and link targets', () => {
    expect(docBlocks('## Links\nSee [the\nguide](https://x.test/a_(b)) now.\n\n- **One**\n- Two\n\n```\na\n\nb\n```'))
      .toEqual(['## Links', 'See the guide now.', '- One', '- Two', 'a\n\nb']);
  });

  it('ignores re-wrapped text and new link targets', () => {
    const a = at(page('## Cloaking', '', 'Cloaking is [bad](https://x.test/1) for', 'users.'));
    const b = at(page('## Cloaking', '', 'Cloaking is', '[bad](https://x.test/2) for users.'));
    expect(docChange(a, b)).toBeNull();
  });

  it('records the passage before and after, under its heading', () => {
    const a = at(page('Intro.', '', '## Cloaking', '', 'Sites may rank lower.', '', 'Same.'));
    const b = at(page('Intro.', '', '## Cloaking', '', 'Sites will be removed.', '', 'Same.', '', 'Brand new.'));
    const change = docChange(a, b)!;
    expect(change.hunks).toEqual([
      { section: 'Cloaking', before: 'Sites may rank lower.', after: 'Sites will be removed.' },
      { section: 'Cloaking', before: null, after: 'Brand new.' },
    ]);
    expect(docChange(a, b)!.id).toBe(change.id);
    const words = wordDiff(change.hunks[0]);
    expect(words.before.map((s) => s.text).join('')).toBe('Sites may rank lower.');
    expect(words.after.filter((s) => s.changed).map((s) => s.text).join(' ')).toContain('removed');
  });

  it('links a changelog entry to changes on its pages from around the same date', () => {
    const change = docChange(at(page('## A', '', 'Old.')), at(page('## A', '', 'New.'), '2026-12-10'))!;
    expect(changesForStory({ day: '2026-12-09', extra: { docUrls: [url] } }, [change])).toEqual([change]);
    expect(changesForStory({ day: '2026-11-01', extra: { docUrls: [url] } }, [change])).toEqual([]);
    expect(changesForStory({ day: '2026-12-09', extra: {} }, [change])).toEqual([]);
  });
});

describe('untrusted feed content', () => {
  it('only accepts http(s) links', () => {
    expect(httpUrl('https://example.com/a')).toBe('https://example.com/a');
    for (const bad of ['javascript:alert(1)', ' JaVaScRiPt:alert(1)', 'data:text/html,x', 'vbscript:x', '/relative', '', null, 7]) expect(httpUrl(bad)).toBeNull();
    expect(absoluteUrl('/a', 'https://example.com/feed')).toBe('https://example.com/a');
    expect(absoluteUrl('java\nscript:alert(1)', 'https://example.com/feed')).toBeNull();
  });

  it('drops a hostile comments link but keeps the story', () => {
    const feed = (comments: string) => `<?xml version="1.0"?><rss version="2.0"><channel><item><title>A</title><link>https://example.com/a</link><comments>${comments}</comments></item></channel></rss>`;
    expect(parseFeed(feed('javascript:alert(1)'), 'https://example.com/feed')).toMatchObject([{ url: 'https://example.com/a', extra: {} }]);
    expect(parseFeed(feed('https://example.com/talk'), 'https://example.com/feed')[0].extra).toEqual({ discussionUrl: 'https://example.com/talk' });
  });

  it('writes JSON that cannot close its <script>, and still parses the same', () => {
    const value = { headline: '</script><script>alert(1)</script><!--' };
    expect(scriptJson(value)).not.toContain('<');
    expect(JSON.parse(scriptJson(value))).toEqual(value);
  });
});

describe('day page addresses', () => {
  const story = (id: string, title: string, firstSeenAt: string, publishedAt: string, sourceCategory: Story['sourceCategory'] = 'press'): Story => ({
    id, title, firstSeenAt, publishedAt, sourceCategory, dedupeKey: id, url: `https://example.com/${id}`, sourceId: id, sourceName: id, day: '', excerpt: null, guid: null, extra: {},
  });

  it('never moves a day once it is published, whatever arrives later', () => {
    const first = [story('a', 'Search Console adds a new report', '2027-02-01T05:20:00Z', '2027-02-01T03:00:00Z')];
    const later = [
      story('b', 'Google: February 2027 core update', '2027-02-01T13:00:00Z', '2027-02-01T12:00:00Z', 'official'),
      story('c', 'Google February 2027 core update is rolling out', '2027-02-02T05:20:00Z', '2027-02-01T15:00:00Z'),
    ];
    const address = dayAddress('2027-02-01', first);
    expect(address).toEqual({ slug: '2027-02-01-search-console-adds-report', former: [] });
    expect(dayAddress('2027-02-01', [...later, ...first]).slug).toBe(address.slug);
  });

  it('keeps the address older days had on 2 January 2027, and redirects the ones before it', () => {
    const edition1 = story('a', 'Search Console adds a new report', '2026-12-08T05:20:00Z', '2026-12-08T03:00:00Z');
    const edition2 = story('b', 'Google: December 2026 spam update', '2026-12-08T13:00:00Z', '2026-12-08T08:29:00Z', 'official');
    const afterFreeze = story('c', 'Google: a late official post', '2027-01-05T13:00:00Z', '2026-12-08T20:00:00Z', 'official');
    const { slug, former } = dayAddress('2026-12-08', [edition1, edition2, afterFreeze]);
    expect(slug).toBe('2026-12-08-google-december-2026-spam-update');
    expect(former).toContain('2026-12-08-search-console-adds-report');
    expect(former).not.toContain(slug);
  });

  // Real published addresses. If this fails, live pages are about to move.
  it('matches addresses already published', () => {
    const at = '2026-12-30T12:51:00Z';
    expect(dayAddress('2026-12-29', [
      story('a', 'Thank you, 2026! (With extra confetti and rubber chickens!)', at, '2026-12-29T09:00:00Z', 'official'),
      story('b', '60 of our biggest announcements in 2026', at, '2026-12-29T17:00:00Z', 'official'),
      story('c', 'Google AI Mode Tests Location Tags On Product Images', at, '2026-12-29T18:00:00Z'),
    ]).slug).toBe('2026-12-29-60-biggest-announcements-2026');
  });
});
