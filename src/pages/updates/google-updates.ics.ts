import type { APIRoute } from 'astro';
import { loadUpdateRecords } from '../../lib/updateExports';
import { toIcs } from '../../lib/updates';

/** Calendar feed: download it, or subscribe to the URL to get new updates as they happen. */
export const GET: APIRoute = async ({ site }) => {
  const now = new Date();
  const body = toIcs(await loadUpdateRecords(site, now), site!.hostname, now);
  return new Response(body, { headers: { 'Content-Type': 'text/calendar; charset=utf-8' } });
};
