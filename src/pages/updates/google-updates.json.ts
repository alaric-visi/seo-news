import type { APIRoute } from 'astro';
import { loadUpdateRecords } from '../../lib/updateExports';

export const GET: APIRoute = async ({ site }) => {
  const now = new Date();
  const body = {
    generated_at: now.toISOString(),
    source: 'https://status.search.google.com/',
    date_time_zone: 'America/Los_Angeles',
    updates: await loadUpdateRecords(site, now),
  };
  return new Response(JSON.stringify(body, null, 2), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
};
