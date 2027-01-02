/**
 * Checks every page of Google's Search documentation for wording changes and saves the
 * paragraphs before and after. The first run only stores the current text to compare with.
 *
 *   npm run news:docs                 # check and save
 *   npm run news:docs -- --dry-run    # check, print what changed, write nothing
 */
import { docChange, docLinks, DOCS_INDEX, markdownUrl, toDocPage } from '../src/lib/docs';
import { getStore } from '../src/lib/store';
import type { DocChange, DocPage } from '../src/lib/types';
import { flag, loadEnv } from './env';

const USER_AGENT = 'SEO-News-Aggregator/1.0 (+https://seo-news.mikehiggins.me.uk/)';
const CONCURRENCY = 4;
const TIMEOUT_MS = 20_000;
/** Fewer pages than this means the navigation moved, not that Google deleted its docs. */
const MIN_PAGES = 50;
/** If more of the docs than this changes at once, Google changed the format, not the advice. */
const MAX_CHANGED_SHARE = 0.4;

loadEnv();

async function get(url: string): Promise<Response> {
  const attempt = () => fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  try {
    const res = await attempt();
    if (res.status < 500) return res;
  } catch { /* network error or timeout: try once more */ }
  await new Promise((r) => setTimeout(r, 2_000));
  return attempt();
}

async function fetchPage(url: string, now: Date): Promise<DocPage | string> {
  try {
    const res = await get(markdownUrl(url));
    if (!res.ok) return `HTTP ${res.status}`;
    // A page that moved would otherwise be compared with a different page's text.
    if (new URL(res.url).pathname !== new URL(markdownUrl(url)).pathname) return `moved to ${res.url}`;
    if (!/^text\/(markdown|plain)/.test(res.headers.get('content-type') ?? '')) return 'not Markdown';
    return toDocPage(url, await res.text(), now) ?? 'no readable content';
  } catch (err) {
    return (err as Error).message;
  }
}

async function main() {
  const dryRun = Boolean(flag('dry-run'));
  const now = new Date();
  const store = getStore(process.env, 'write');
  const stored = new Map((await store.listDocPages()).map((p) => [p.url, p]));

  const index = await get(DOCS_INDEX);
  if (!index.ok) throw new Error(`Documentation index: HTTP ${index.status}`);
  const urls = docLinks(await index.text());
  if (urls.length < MIN_PAGES) throw new Error(`Only ${urls.length} documentation pages found; the navigation may have changed.`);

  const queue = [...urls];
  const fresh: DocPage[] = [];
  const skipped: string[] = [];
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      for (let url = queue.shift(); url; url = queue.shift()) {
        const page = await fetchPage(url, now);
        if (typeof page === 'string') skipped.push(`${url}: ${page}`);
        else fresh.push(page);
      }
    }),
  );

  const changed = fresh.filter((p) => stored.has(p.url) && stored.get(p.url)!.hash !== p.hash);
  const added = fresh.filter((p) => !stored.has(p.url));
  const compared = fresh.length - added.length;
  let changes = changed.map((p) => docChange(stored.get(p.url)!, p)).filter((c): c is DocChange => c !== null);
  if (compared >= MIN_PAGES && changes.length / compared > MAX_CHANGED_SHARE) {
    console.warn(`::warning title=Docs format changed::${changes.length} of ${compared} pages differ at once. Saving the new text without recording changes.`);
    changes = [];
  }

  console.log(`${fresh.length} of ${urls.length} pages read: ${added.length} new, ${changes.length} reworded, ${skipped.length} skipped.`);
  for (const s of skipped) console.log(`  skipped ${s}`);
  for (const c of changes) {
    console.log(`  ${c.title} (${c.hunks.length} ${c.hunks.length === 1 ? 'passage' : 'passages'}) ${c.url}`);
  }
  if (dryRun) return;

  // Changes first: if the second write fails, the next run finds the same change again and
  // its id stops it being saved twice. The other way round it would be lost.
  await store.insertDocChanges(changes);
  await store.upsertDocPages([...added, ...changed]);
}

main().catch((err) => {
  // Optional, like the summaries: report it, but let the news go out.
  console.error(`::warning title=Docs check skipped::${(err as Error).message}`);
});
