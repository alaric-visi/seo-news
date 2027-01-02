import type { APIRoute } from 'astro';
import { loadUpdateRecords } from '../../lib/updateExports';
import { dailyRecords, toCsv } from '../../lib/updates';

/** One row per day, to join on date with Search Console or GA4 exports. */
export const GET: APIRoute = async ({ site }) => {
  const now = new Date();
  const rows = dailyRecords(await loadUpdateRecords(site, now), now);
  const body = toCsv(
    ['date', 'update_active', 'updates_count', 'updates', 'overlap'],
    rows.map((r) => [r.date, r.updates.length > 0, r.updates.length, r.updates.join('; '), r.overlap]),
  );
  return new Response(body, { headers: { 'Content-Type': 'text/csv; charset=utf-8' } });
};
