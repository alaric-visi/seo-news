import { href, updateHref } from './paths';
import { loadNews } from './query';
import { updateRecords } from './updates';

/** Download names under /updates/. Linked from spreadsheets and calendars, so never rename them. */
export const EXPORTS = {
  csv: 'updates/google-updates.csv',
  daily: 'updates/google-updates-daily.csv',
  ics: 'updates/google-updates.ics',
  json: 'updates/google-updates.json',
} as const;

export const exportHref = (kind: keyof typeof EXPORTS) => href(EXPORTS[kind]);

export async function loadUpdateRecords(site: URL | undefined, now: Date) {
  const data = await loadNews();
  return updateRecords(data.incidents, (i) => new URL(updateHref(data.incidentSlugs.get(i.id)!), site).toString(), now);
}
