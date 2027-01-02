import type { APIRoute } from 'astro';
import { dayHref } from '../lib/paths';
import { loadNews } from '../lib/query';

/**
 * [from, to] for each address a day page used to have. The day-redirects step in
 * astro.config.mjs turns this into 301s and deletes it, so it is never published.
 */
export const GET: APIRoute = async () => {
  const data = await loadNews();
  const pairs = [...data.formerDaySlugs].map(([from, day]) => [dayHref(from), dayHref(day, data.daySlugs)]);
  return new Response(JSON.stringify(pairs), { headers: { 'Content-Type': 'application/json' } });
};
