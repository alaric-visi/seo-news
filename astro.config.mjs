import { appendFileSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';
import tailwind from '@astrojs/tailwind';
import * as pagefind from 'pagefind';

/**
 * Appends 301 redirects to each day's permanent /YYYY-MM-DD-<slug>/ URL, from the bare date
 * and from any address the page had before (listed in /day-redirects.json, then removed).
 */
function dayRedirects() {
  return {
    name: 'day-redirects',
    hooks: {
      'astro:build:done': async ({ dir, pages }) => {
        const file = new URL('day-redirects.json', dir);
        const former = JSON.parse(await readFile(file, 'utf8'));
        await rm(file);
        const lines = former.map(([from, to]) => `${from}  ${to}   301`);
        for (const { pathname } of pages) {
          const clean = pathname.replace(/^\/+|\/+$/g, '');
          const m = /^(\d{4}-\d{2}-\d{2})-(.+)$/.exec(clean);
          if (!m) continue;
          const day = m[1];
          lines.push(`/${day}   /${clean}/   301!`, `/${day}/  /${clean}/   301!`);
        }
        if (lines.length) {
          lines.sort();
          appendFileSync(new URL('_redirects', dir), `\n# Canonical descriptive day URLs\n${lines.join('\n')}\n`);
        }
      },
    },
  };
}

/** Builds the search index (one record per story) from /search-records.json, then removes that file. */
function searchIndex() {
  return {
    name: 'search-index',
    hooks: {
      'astro:build:done': async ({ dir, logger }) => {
        const file = new URL('search-records.json', dir);
        const records = JSON.parse(await readFile(file, 'utf8'));
        const check = ({ errors }) => {
          if (errors.length) throw new Error(`Search index: ${errors.join('; ')}`);
        };
        const created = await pagefind.createIndex();
        check(created);
        for (const record of records) check(await created.index.addCustomRecord(record));
        check(await created.index.writeFiles({ outputPath: fileURLToPath(new URL('pagefind/', dir)) }));
        await pagefind.close();
        await rm(file);
        logger.info(`${records.length} stories indexed for search`);
      },
    },
  };
}

// Served at the root of its own subdomain.
export default defineConfig({
  site: 'https://seo-news.mikehiggins.me.uk',
  trailingSlash: 'always',
  build: { format: 'directory' },
  integrations: [tailwind({ applyBaseStyles: false }), dayRedirects(), searchIndex()],
});
