import type { APIRoute } from 'astro';
import { loadUpdateRecords } from '../../lib/updateExports';
import { toCsv } from '../../lib/updates';

/** One row per Google update or incident. */
export const GET: APIRoute = async ({ site }) => {
  const records = await loadUpdateRecords(site, new Date());
  const header = ['name', 'type', 'status', 'announced_date', 'start_date', 'end_date', 'start_utc', 'end_utc', 'days', 'overlaps_with', 'page', 'official_page'] as const;
  const body = toCsv([...header], records.map((r) => header.map((k) => (k === 'overlaps_with' ? r.overlaps_with.join('; ') : r[k]))));
  return new Response(body, { headers: { 'Content-Type': 'text/csv; charset=utf-8' } });
};
