import type { ImpactLevel } from '../lib/types';

/**
 * Impact rules: how much a story is likely to matter to someone doing SEO work.
 * Worked out at build time, like tags, so editing a rule here re-ranks the whole archive
 * on the next build. The first matching rule wins, and its `reason` is shown to readers.
 *
 * - act:   check your sites. Ranking updates, search incidents, policy and eligibility changes.
 * - watch: search is changing. Features, reports, documentation, tests with data.
 * - fyi:   everything else.
 */
export interface ImpactRule {
  level: ImpactLevel;
  reason: string;
  /** Matched against the headline. */
  title?: RegExp;
  /** Matched against the feed's description as well. Keep these patterns narrow. */
  text?: RegExp;
  /** Only for stories from these sources. */
  sources?: string[];
}

export const IMPACT_LABELS: Record<ImpactLevel, string> = { act: 'Act now', watch: 'Watch', fyi: 'FYI' };

export const IMPACT_HELP: Record<ImpactLevel, string> = {
  act: 'Worth checking your sites for: a ranking update, a search incident, or a policy or eligibility change.',
  watch: 'Search is changing here, but nothing needs doing today.',
  fyi: 'Background reading.',
};

/** Official feeds about Search itself. Google's and OpenAI's consumer blogs are deliberately not here. */
export const SEARCH_AUTHORITY_SOURCES = [
  'google-search-status', 'google-search-central', 'google-search-docs', 'schema-org', 'bing-webmaster-blog',
];

/** Official, but mostly consumer and business product news: listed after the trade press when otherwise equal. */
export const CONSUMER_SOURCES = ['google-keyword-search', 'openai-news', 'bing-search-blog'];

/** Round-ups and site housekeeping. Always FYI and listed last, whatever else the headline mentions. */
export const ROUNDUP_PATTERNS: RegExp[] = [
  /\bdoodles?\b/i,
  /\brecap\b/i,
  /\binfographic\b/i,
  /\b(year|month|week) in (review|search)\b/i,
  /\b(top contributors|most commented|what we.?re (watching|reading)|thank you)\b/i,
  /\b\d+ (of )?our (most|biggest|best|favou?rite)\b/i,
  /^premium email\b/i,
  /\btranscript$/i,
  /\bwins? (the )?(best|award)\b/i,
];

/** Seasonal posts: listed last too, unless a rule below says the story matters ("…suspensions over Christmas"). */
export const SEASONAL_PATTERNS: RegExp[] = [
  /\b(santa|fireworks|confetti|christmas|thanksgiving|halloween|new year.?s?|happy holidays)\b/i,
  /\b(holiday|gift|black friday) (plans?|guide|trends?|shopping)\b/i,
  /\bresolutions\b/i,
];

export const IMPACT_RULES: ImpactRule[] = [
  // --- Act now ---
  { level: 'watch', reason: 'Ranking update announced, not started', sources: ['google-search-status'], text: /\bpre-?announced\b/i },
  { level: 'act', reason: 'Google Search Status Dashboard', sources: ['google-search-status'] },
  {
    level: 'act',
    reason: 'Official policy or eligibility change',
    sources: SEARCH_AUTHORITY_SOURCES,
    title: /\b(spam polic(y|ies)|eligib\w+|deprecat\w+|retir(e|es|ed|ing)|sunset\w*|no longer|remov(e|es|ed|ing)|requirements?|must|deadline)\b/i,
  },
  {
    level: 'act',
    reason: 'Official change that can affect ranking',
    sources: SEARCH_AUTHORITY_SOURCES,
    text: /\b(demot(ed|ion)|manual actions?|(can|may) affect ranking|no longer (supported|eligible|shown))\b/i,
  },
  {
    level: 'act',
    reason: 'Ranking update starting or ending',
    title: /\b(core|spam|discover|reviews?) update\b.*\b(rolling out|rolls out|released?|launche[sd]|begins|starts?|is (live|here|done|complete)|completed?|finished)\b/i,
  },
  {
    level: 'act',
    reason: 'Ranking update starting or ending',
    title: /\b(releases?|launches|rolls out|confirms|completes?|finishes)\b.*\b(core|spam|discover|reviews?) update\b/i,
  },
  {
    level: 'act',
    reason: 'Search feature or tool being withdrawn',
    title: /\b(google|bing|search console|structured data|schema|rich results?|indexnow|business profile)\b.*\b(deprecat\w+|sunset\w*|shut(s|ting)? down|dropp(ed|ing) support|ends? support|no longer supports?)\b/i,
  },

  // --- Watch, with the FYI exceptions that would otherwise match a broad Watch rule ---
  { level: 'fyi', reason: 'Event or training', title: /\b(search central live|learning paths?|playlists?|meetups?|conference)\b/i },
  { level: 'watch', reason: 'Official search guidance', sources: SEARCH_AUTHORITY_SOURCES },
  { level: 'fyi', reason: 'Guide', title: /^(how to|what is|\d+ (best|ways?|tips|steps)|the \d+ best|a beginner)\b/i },
  { level: 'fyi', reason: 'Paid search', title: /\b(google ads|search ads|shopping ads|local services ads|performance max|pmax|ads accounts?)\b/i },
  { level: 'watch', reason: 'Quality rater guidelines', title: /\bquality rater\b|\brater guidelines\b/i },
  { level: 'watch', reason: 'Algorithm update coverage', title: /\b(core|spam|discover|reviews?|algorithm|ranking) updates?\b|\b(volatil\w+|deindex\w*|de-index\w*|manual actions?|penalt(y|ies))\b/i },
  { level: 'watch', reason: 'Search Console and API changes', title: /\bsearch console\b|\bgsc\b|\bindexing api\b|\bwebmaster tools\b/i },
  { level: 'watch', reason: 'Crawling, indexing or markup', title: /\b(crawl\w*|googlebot|bingbot|gptbot|oai-searchbot|indexing|indexed|robots\.txt|noindex|canonicals?|sitemaps?|hreflang|structured data|schema markup|rich results?|core web vitals|llms\.txt)\b/i },
  { level: 'watch', reason: 'AI answers in search', title: /\b(ai overviews?|ai mode|chatgpt search|gemini)\b.*\b(add(s|ed)?|tests?|testing|launch\w*|roll\w*|show\w*|cut|ctr|clicks?|traffic|cit(e|ed|es|ing|ation|ations))\b|\b(add(s|ed)?|tests?|testing|launch\w*|show\w*|clicks?|cit(ed|ations?)|traffic)\b.*\b(ai overviews?|ai mode|chatgpt search)\b/i },
  { level: 'watch', reason: 'Visibility or traffic shift', title: /\b(lost|loses?|drop(s|ped)?|gain(s|ed)?|hit|spikes?|plunge\w*|surge\w*)\b.*\b(visibility|traffic|rankings?|impressions|clicks|google search)\b|\b(visibility|traffic|rankings?|impressions|clicks)\b.*\b(lost|loses?|drops?|dropped|hit|spikes?|plunge\w*|surge\w*)\b/i },
  { level: 'watch', reason: 'Local search change', title: /\bbusiness profiles?\b.*\b(suspen\w+|bans?|remov\w+|new|adds?|update\w*|change[sd])\b|\b(suspen\w+|bans?)\b.*\bbusiness profiles?\b|\b(review (bans?|removals?)|local pack)\b/i },
  { level: 'watch', reason: 'Publisher and merchant tools', title: /\b(publisher center|merchant center)\b/i },
  { level: 'watch', reason: 'Google said', title: /^google( says|:)|\bgoogle says\b|\b(mueller|illyes|danny sullivan)\b/i },
  { level: 'watch', reason: 'Test or study with data', title: /\b(study|split[- ]test|seo test|case study|\d+(\.\d+)?%|\d+ (million|billion))\b/i, sources: ['searchpilot', 'ahrefs', 'semrush', 'sistrix', 'sparktoro', 'moz', 'gsqi', 'amsive', 'growth-memo', 'sterling-sky', 'ipullrank', 'oncrawl'] },
];
