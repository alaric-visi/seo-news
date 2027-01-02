# Development notes

Technical notes for running and changing SEO News. The [README](../README.md) describes what it is.

## How it works

```
GitHub Action (05:15 UTC daily)
  1. npm run news:fetch       feeds -> Supabase (new stories, Google incidents, run log)
  2. npm run news:docs        Google's documentation text -> wording changes -> Supabase
  3. npm run news:summarise   DeepSeek paragraph summaries + a daily intro -> Supabase
  4. POST Netlify build hook
Netlify build
  Astro reads Supabase (read-only key) and renders static pages
```

- **Sources** live in [`src/config/sources.ts`](../src/config/sources.ts). Add, remove or set `enabled: false`.
- **Tags** are keyword rules in [`src/config/tags.ts`](../src/config/tags.ts). They are applied at build time, so editing a rule re-tags the whole archive.
- **Impact** rules are in [`src/config/impact.ts`](../src/config/impact.ts): first match wins, and each story is "Act now", "Watch" or "FYI". Like tags, they apply at build time to the whole archive.
- **Ranking and balance** ([`src/lib/impact.ts`](../src/lib/impact.ts)): groups are listed by impact, then by how many outlets covered them. A source gets about a quarter of a day's list (at least 3 stories); the rest, with recaps and seasonal posts, folds underneath. "Act now" and multi-outlet stories never fold.
- **Day URLs are permanent** ([`src/lib/dayUrls.ts`](../src/lib/dayUrls.ts)). A day keeps the address it was first published with: the slug is worked out only from the stories in that first edition (by `first_seen_at`), so later stories and impact rules can't move it. Days published before 2 January 2027 keep the address they had then, and addresses they used earlier redirect with a 301. Changing `slugify()` or the clustering rules can still move pages, and the tests should catch that.
- **Google update dates** ([`src/lib/updates.ts`](../src/lib/updates.ts)): Google announces some updates before releasing them, and the dashboard's "begin" is then the announcement. `rolloutOf()` reads the real start from the "Released…" entry. Overlaps, exports and the "rolling out" label all use it.
- **Documentation changes** ([`src/lib/docs.ts`](../src/lib/docs.ts), [`scripts/docs.ts`](../scripts/docs.ts)): the script reads each Search documentation page as Markdown, compares it with the stored text and saves the passages that changed. The first run only stores a baseline. Google's text is CC BY 4.0, so keep the credit on `/docs-changes/`.
- **Search**: `/search-records.json` is rendered at build time, turned into a Pagefind index by the `searchIndex()` step in `astro.config.mjs`, then deleted. There is no index under `npm run dev`; use `npm run build` and `npm run preview`.
- **Grouping** ([`src/lib/cluster.ts`](../src/lib/cluster.ts)) joins stories about the same named Google update ("November 2026 core update") and near-identical headlines from different outlets within 48 hours.
- **Days** are London days, worked out when a story is first saved.
- **Feed text is untrusted.** Links must pass `httpUrl()`, which only allows http and https, and JSON inside a `<script>` must go through `scriptJson()`.
- A failing or malformed feed is logged (and shown as a warning in the Action) and the rest carry on. The run only fails if every source fails.
- If Supabase is unreachable during a Netlify build, the build fails and Netlify keeps serving the previous deploy.

## Pages

On https://seo-news.mikehiggins.me.uk:

| Path | |
|---|---|
| `/` | Latest full day, "so far today", Google updates panel, calendar |
| `/2026-11-10-google-november-2026-core-update/` | One day (`/2026-11-10/` 301 redirects here): AI intro, stories grouped by event, previous/next day |
| `/updates/november-2026-core-update/` | One page per Google Search Status Dashboard incident, with rollout timeline and matched coverage |
| `/updates/` | Every Google update, overlapping rollouts, and the exports below |
| `/updates/google-updates.csv` | One row per update. Dates are US Pacific, like Search Console |
| `/updates/google-updates-daily.csv` | One row per day, to join to Search Console or GA4 data |
| `/updates/google-updates.ics` | Calendar feed |
| `/updates/google-updates.json` | The same records as the first CSV. Add fields, don't rename them |
| `/docs-changes/` | Wording changes in Google's Search documentation, before and after |
| `/search/` | Search with topic, source type, source, impact and date filters, kept in the URL |
| `/archive/` | Month calendars |
| `/tag/core-update/` | One page per tag that has stories |
| `/rss.xml` | Our feed (latest 50 stories, linking to the originals) |
| `/sitemap.xml` | The app's own sitemap |

Pages are indexable, and `robots.txt` points to the sitemap. Set `SEO_NEWS_NOINDEX=true` on a deploy (e.g. staging) to add `noindex` everywhere. Old `/tools/seo-news/…` links 301 to the root.

## Local development

```bash
npm install
cp .env.example .env          # set NEWS_STORE=local to work without Supabase
npm run news:fetch            # fetch every feed into the store
npm run news:fetch -- --dry-run          # fetch and parse only, write nothing
npm run news:fetch -- --source=moz       # one source
npm run news:docs -- --dry-run           # compare Google's documentation, write nothing
npm run news:summarise -- --dry-run      # show the DeepSeek requests without sending
npm run dev                   # http://localhost:4321/
npm test
```

With `NEWS_STORE=local` everything is stored in `.data/local-store.json` (git-ignored).

## Setup

### 1. Supabase (project `seo-news`)

Run [`supabase/migrations/20261112000000_init.sql`](../supabase/migrations/20261112000000_init.sql) once in the
SQL editor, then [`20270102000000_doc_changes.sql`](../supabase/migrations/20270102000000_doc_changes.sql)
for documentation changes. Without the second file the site still builds; `/docs-changes/` stays empty. Row-level security lets the publishable key read the public tables; only
the secret key can write.

### 2. GitHub repository secrets

| Secret | Value |
|---|---|
| `SUPABASE_URL` | `https://xayayfpwxnmtrlojjcua.supabase.co` |
| `SUPABASE_SECRET_KEY` | Supabase secret (or legacy `service_role`) key |
| `DEEPSEEK_API_KEY` | DeepSeek API key (optional: without it summaries are skipped) |
| `NETLIFY_BUILD_HOOK` | Netlify build hook URL |

Optional repository variable `DEEPSEEK_MODEL`: `deepseek-flash` (default) or `deepseek-v4-pro`.

### 3. Netlify site

Connect this repository. Build settings come from `netlify.toml`. Environment variables:

| Variable | Value |
|---|---|
| `SUPABASE_URL` | as above |
| `SUPABASE_PUBLISHABLE_KEY` | Supabase publishable (or legacy `anon`) key, read-only |
| `NEWS_STORE` | `supabase` |
| `PUBLIC_GA_ID` | optional, e.g. `G-RV46FH6BMG` |

Never give Netlify the secret key. Create a build hook (Site configuration → Build hooks) and store it as `NETLIFY_BUILD_HOOK` in GitHub.

## Search Console

Add `https://seo-news.mikehiggins.me.uk/` as a property in Google Search Console and Bing
Webmaster Tools, and submit `https://seo-news.mikehiggins.me.uk/sitemap.xml`.

## AI summaries

[`scripts/summarise.ts`](../scripts/summarise.ts) sends one request per day to DeepSeek
(`deepseek-flash`, JSON mode, thinking off) containing that day's headlines and
excerpts. It writes a sharp 2 to 3 sentence technical paragraph per new story and,
for days with 5+ stories, a short intro, which is rewritten when late stories arrive.
Pass `--upgrade` to regenerate summaries written by older prompt versions. The prompt
(in [`src/lib/llm/prompt.ts`](../src/lib/llm/prompt.ts)) enforces British English,
no Oxford commas, no em dashes and allows only facts in the headline and excerpt.
Every summary is labelled "AI summary" on the page and stored with its model and
prompt version (`v4`). At current prices this costs well under $1 a month.

## Later

- **Email digest:** `groupsForDay()` in `src/lib/query.ts` already produces one day's stories, grouped; add a `digest_sends` table and a step in the Action.
- **Volatility data:** add a `volatility_readings` table and a panel beside Google updates.

## Launch film

The README video is generated from code in [`media/launch/`](../media/launch/): one HTML scene
(`film.js`, every frame a pure function of time), an original score and sound effects
(`audio.mjs`), and a Playwright + ffmpeg renderer (`render.mjs`). See [`media/launch/PLAN.md`](../media/launch/PLAN.md).

```bash
cd media/launch && npm install
node cues.mjs && node audio.mjs   # sound cues from the film, then the soundtrack
node render.mjs --draft           # quick 540p check
node render.mjs                   # 1080p60 with motion blur -> out/seo-news-launch.mp4
```
