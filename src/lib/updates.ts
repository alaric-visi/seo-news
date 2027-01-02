import { addDays, daysBetween, londonDay, pacificDay } from './dates';
import type { GoogleIncident } from './types';

export const isRanking = (i: GoogleIncident) => i.serviceName === 'Ranking';

/** "Google November 2026 core update": the dashboard leaves the company name out. */
export const fullUpdateName = (i: GoogleIncident) => (/^google\b/i.test(i.title) ? i.title : `Google ${i.title}`);

export interface Rollout {
  phase: 'announced' | 'active' | 'complete';
  /** When Google announced it ahead of time; null if it was announced as it started. */
  announcedAt: string | null;
  /** When it really started; null while it is only announced. */
  startAt: string | null;
  /** False when Google gave only a date, so the time in startAt is a placeholder. */
  startTimeKnown: boolean;
  endAt: string | null;
}

/**
 * When an update really rolled out. Google announces some updates days or weeks ahead, and
 * then the dashboard's own "begin" is the announcement: the start is in the later update,
 * "Released the December 2026 core update on December 2, 2026."
 */
export function rolloutOf(i: GoogleIncident): Rollout {
  const endAt = i.endAt;
  const from = (startAt: string | null, announcedAt: string | null, startTimeKnown = true): Rollout => ({
    phase: endAt ? 'complete' : startAt ? 'active' : 'announced', announcedAt, startAt, startTimeKnown, endAt,
  });
  const updates = [...i.updates].sort((a, b) => Date.parse(a.when) - Date.parse(b.when));
  const announced = updates.find((u) => /^\s*pre-?announced\b/i.test(u.text));
  if (!isRanking(i) || !announced) return from(i.beginAt, null);

  const released = updates.find((u) => /^\s*released\b/i.test(u.text));
  if (!released) return from(endAt ? i.beginAt : null, i.beginAt);
  const dated = /^[^.]*\bon ([A-Z][a-z]+ \d{1,2}, 20\d\d)\b/.exec(released.text.trim());
  // Midday UTC falls on the same calendar day in both London and US Pacific time.
  const day = dated ? new Date(`${dated[1]} 12:00 UTC`) : null;
  return day && !Number.isNaN(day.getTime())
    ? from(day.toISOString(), i.beginAt, false)
    : from(released.when, i.beginAt);
}

/** Two ranking updates rolling out at the same time. */
export interface Overlap {
  other: GoogleIncident;
  /** First and last London day both were rolling out. */
  from: string;
  to: string;
  days: number;
  /** Neither update has finished, so the overlap is still growing. */
  ongoing: boolean;
}

/** A ranking update's rollout in milliseconds, open ones running until `now`; null if it hasn't started. */
function span(i: GoogleIncident, now: Date): { start: number; end: number } | null {
  const { startAt, endAt } = rolloutOf(i);
  if (!isRanking(i) || !startAt) return null;
  const start = Date.parse(startAt);
  return { start, end: endAt ? Date.parse(endAt) : Math.max(now.getTime(), start) };
}

/**
 * Other ranking updates that were rolling out during this one, earliest first. Updates that
 * are only announced never count, nor does one that starts the moment another ends.
 */
export function overlapsFor(incident: GoogleIncident, all: GoogleIncident[], now: Date = new Date()): Overlap[] {
  const a = span(incident, now);
  if (!a) return [];
  return all
    .flatMap((other) => {
      const b = other.id === incident.id ? null : span(other, now);
      if (!b || b.start >= a.end || a.start >= b.end) return [];
      const from = londonDay(new Date(Math.max(a.start, b.start)));
      const to = londonDay(new Date(Math.min(a.end, b.end)));
      return [{ start: b.start, overlap: { other, from, to, days: daysBetween(from, to) + 1, ongoing: !incident.endAt && !other.endAt } }];
    })
    .sort((x, y) => x.start - y.start)
    .map((x) => x.overlap);
}

/** Ranking updates rolling out at any point on a London day, earliest first. */
export function rankingUpdatesOn(day: string, all: GoogleIncident[], now: Date = new Date()): GoogleIncident[] {
  return all
    .map((incident) => ({ incident, s: span(incident, now) }))
    .filter(({ s }) => s && londonDay(new Date(s.start)) <= day && londonDay(new Date(s.end)) >= day)
    .sort((a, b) => a.s!.start - b.s!.start)
    .map(({ incident }) => incident);
}

export type UpdateType = 'core' | 'spam' | 'discover' | 'reviews' | 'other ranking' | 'incident';

export function updateType(i: GoogleIncident): UpdateType {
  if (!isRanking(i)) return 'incident';
  const m = /\b(core|spam|discover|reviews)\b/i.exec(i.title);
  return m ? (m[1].toLowerCase() as UpdateType) : 'other ranking';
}

/** One update as exported to CSV and JSON. Column names are part of a public format: add, don't rename. */
export interface UpdateRecord {
  name: string;
  type: UpdateType;
  status: 'announced' | 'rolling out' | 'complete';
  /** Set only when Google announced the update before releasing it. */
  announced_date: string | null;
  /** US Pacific days, to line up with Search Console. Null until the rollout starts. */
  start_date: string | null;
  end_date: string | null;
  /** Null if Google gave a date but no time. */
  start_utc: string | null;
  end_utc: string | null;
  /** Calendar days touched, counting the first and last. To date, if still rolling out. */
  days: number | null;
  overlaps_with: string[];
  page: string;
  official_page: string;
}

const utc = (iso: string) => new Date(iso).toISOString().replace('.000Z', 'Z');
const STATUS = { announced: 'announced', active: 'rolling out', complete: 'complete' } as const;

/** Every dashboard incident, oldest first. */
export function updateRecords(incidents: GoogleIncident[], pageUrl: (i: GoogleIncident) => string, now: Date = new Date()): UpdateRecord[] {
  return incidents
    .map((i) => ({ i, r: rolloutOf(i) }))
    .sort((a, b) => (a.r.startAt ?? '9').localeCompare(b.r.startAt ?? '9') || a.i.beginAt.localeCompare(b.i.beginAt))
    .map(({ i, r }) => {
      const start = r.startAt && pacificDay(r.startAt);
      const end = r.endAt && pacificDay(r.endAt);
      return {
        name: fullUpdateName(i),
        type: updateType(i),
        status: STATUS[r.phase],
        announced_date: r.announcedAt && pacificDay(r.announcedAt),
        start_date: start,
        end_date: end,
        start_utc: r.startAt && r.startTimeKnown ? utc(r.startAt) : null,
        end_utc: r.endAt && utc(r.endAt),
        days: start ? daysBetween(start, end ?? pacificDay(now)) + 1 : null,
        overlaps_with: overlapsFor(i, incidents, now).map((o) => fullUpdateName(o.other)),
        page: pageUrl(i),
        official_page: i.uri,
      };
    });
}

/** One row per day since the first update, for joining to daily Search Console or GA4 data. */
export function dailyRecords(records: UpdateRecord[], now: Date = new Date()) {
  const last = pacificDay(now);
  const ranking = records.flatMap((r) =>
    r.type !== 'incident' && r.start_date ? [{ name: r.name, start: r.start_date, end: r.end_date ?? last }] : [],
  );
  if (!ranking.length) return [];
  const rows: { date: string; updates: string[]; overlap: boolean }[] = [];
  for (let date = ranking[0].start; date <= last; date = addDays(date, 1)) {
    const updates = ranking.filter((r) => r.start <= date && r.end >= date).map((r) => r.name);
    rows.push({ date, updates, overlap: updates.length > 1 });
  }
  return rows;
}

/** RFC 4180 CSV. Cells a spreadsheet would run as a formula are prefixed with an apostrophe. */
export function toCsv(header: string[], rows: (string | number | boolean | null)[][]): string {
  const cell = (v: string | number | boolean | null) => {
    let s = v === null ? '' : String(v);
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

const icsText = (s: string) => s.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');

/** RFC 5545 allows 75 bytes a line; longer ones continue on the next line after a space. */
function fold(line: string): string {
  const out: string[] = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length;
    if (bytes + n > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = '';
      bytes = 0;
    }
    cur += ch;
    bytes += n;
  }
  return [...out, cur].join('\r\n ');
}

/** An iCalendar feed with one all-day event per update. Subscribers see end dates filled in later. */
export function toIcs(records: UpdateRecord[], uidHost: string, now: Date = new Date()): string {
  const compact = (day: string) => day.replace(/-/g, '');
  const stamp = now.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//SEO News//Google updates//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'X-WR-CALNAME:Google updates (SEO News)', 'REFRESH-INTERVAL;VALUE=DURATION:PT12H', 'X-PUBLISHED-TTL:PT12H',
    ...records.flatMap((r) => [
      'BEGIN:VEVENT',
      `UID:${icsText(r.official_page.split('/').filter(Boolean).pop() ?? r.name)}@${uidHost}`,
      `DTSTAMP:${stamp}`,
      // An update that is only announced sits on its announcement day until it starts.
      `DTSTART;VALUE=DATE:${compact(r.start_date ?? r.announced_date!)}`,
      // DTEND is the day after the last one.
      `DTEND;VALUE=DATE:${compact(addDays(r.end_date ?? (r.start_date ? pacificDay(now) : r.announced_date!), 1))}`,
      `SUMMARY:${icsText(r.name + { announced: ' announced (not started)', 'rolling out': ' (still rolling out)', complete: '' }[r.status])}`,
      `DESCRIPTION:${icsText(
        [
          { announced: 'Announced, not rolling out yet.', 'rolling out': `Day ${r.days}, no end date yet.`, complete: `${r.days} day${r.days === 1 ? '' : 's'}.` }[r.status],
          r.overlaps_with.length ? `Overlaps with: ${r.overlaps_with.join(', ')}.` : '',
          `Official status: ${r.official_page}`,
        ].filter(Boolean).join('\n'),
      )}`,
      `URL:${r.page}`,
      'TRANSP:TRANSPARENT',
      'END:VEVENT',
    ]),
    'END:VCALENDAR',
  ];
  return lines.map(fold).join('\r\n') + '\r\n';
}
