import { createHash } from 'node:crypto';
import { diffArrays, diffWordsWithSpace } from 'diff';
import { daysBetween, londonDay } from './dates';
import type { DocChange, DocHunk, DocPage } from './types';

/** Any documentation page carries the full navigation, so one page lists them all. */
export const DOCS_INDEX = 'https://developers.google.com/search/docs';
const DOCS_PREFIX = `${DOCS_INDEX}/`;

/** The documentation page a link points to (no fragment, query or trailing slash), or null. */
export function docPageUrl(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw, DOCS_PREFIX);
  } catch {
    return null;
  }
  const clean = `https://${u.hostname}${u.pathname}`.replace(/\/+$/, '');
  return clean.startsWith(DOCS_PREFIX) ? clean : null;
}

/** Documentation pages linked from a piece of HTML, in order, without repeats. */
export function docLinks(html: string): string[] {
  const urls = [...html.matchAll(/href=(?:"([^"]+)"|'([^']+)')/gi)].map((m) => docPageUrl((m[1] ?? m[2]).replace(/&amp;/g, '&')));
  return [...new Set(urls.filter((u): u is string => u !== null))];
}

/** Google serves a Markdown copy of every documentation page at this address. */
export const markdownUrl = (pageUrl: string) => `${pageUrl}.md.txt`;

/** Markdown reduced to what a reader sees: link targets, images and emphasis marks go. */
function readable(md: string): string {
  return md
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\((?:[^()\s]|\([^()]*\))*(?:\s+"[^"]*")?\)/g, '$1')
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '$2');
}

/**
 * Splits a page into comparable blocks: headings, paragraphs, list items and code samples.
 * Line wrapping is ignored, so re-flowed text doesn't count as a change.
 */
export function docBlocks(markdown: string): string[] {
  const blocks: string[] = [];
  let cur: string[] = [];
  let code: string[] | null = null;
  const flush = () => {
    const text = readable(cur.join(' ')).replace(/\s+/g, ' ').trim();
    if (text) blocks.push(text);
    cur = [];
  };
  for (const line of markdown.replace(/\r/g, '').split('\n')) {
    if (/^\s*```/.test(line)) {
      if (code) {
        if (code.length) blocks.push(code.join('\n'));
        code = null;
      } else {
        flush();
        code = [];
      }
    } else if (code) code.push(line.trimEnd());
    else if (!line.trim()) flush();
    else {
      if (/^\s*(#{1,6}\s|[-*+]\s|\d+\.\s|\|)/.test(line)) flush();
      cur.push(line.trim());
      if (/^#{1,6}\s/.test(line)) flush();
    }
  }
  flush();
  if (code?.length) blocks.push(code.join('\n'));
  return blocks;
}

const hash = (s: string) => createHash('sha256').update(s).digest('hex');

/** A downloaded Markdown page, ready to store and compare. Null if it doesn't look like a page. */
export function toDocPage(url: string, markdown: string, now: Date): DocPage | null {
  const blocks = docBlocks(markdown);
  // The first heading is the <title>, usually followed by the same words as the page's own heading.
  const title = /^#\s+(.+)$/.exec(blocks[0] ?? '')?.[1].split(' | ')[0].trim();
  if (!title || blocks.length < 3) return null;
  const content = blocks.slice(1).join('\n\n');
  return { url, title, content, hash: hash(content), updatedAt: now.toISOString() };
}

const isHeading = (b: string) => /^#{1,6}\s/.test(b);
const headingText = (b: string) => b.replace(/^#+\s+/, '');

/** Paragraphs that differ between two versions, each with the heading it sits under. */
export function diffDocs(before: string, after: string): DocHunk[] {
  const hunks: DocHunk[] = [];
  let section: string | null = null;
  let removed: string[] = [];
  let added: string[] = [];
  const flush = () => {
    if (removed.length || added.length) {
      hunks.push({ section, before: removed.join('\n\n') || null, after: added.join('\n\n') || null });
    }
    removed = [];
    added = [];
  };
  for (const part of diffArrays(before.split('\n\n'), after.split('\n\n'))) {
    if (part.removed) removed.push(...part.value);
    else if (part.added) added.push(...part.value);
    else {
      flush();
      const heading = part.value.filter(isHeading).pop();
      if (heading) section = headingText(heading);
    }
  }
  flush();
  return hunks;
}

/** The change between a stored page and a fresh copy, or null if the wording is the same. */
export function docChange(prev: DocPage, next: DocPage): DocChange | null {
  if (prev.hash === next.hash) return null;
  const hunks = diffDocs(prev.content, next.content);
  if (!hunks.length) return null;
  return {
    id: hash(`${next.url}\n${prev.hash}\n${next.hash}`).slice(0, 16),
    url: next.url,
    title: next.title,
    detectedAt: next.updatedAt,
    day: londonDay(next.updatedAt),
    hunks,
  };
}

export interface Segment { text: string; changed: boolean }

/** Unchanged text longer than this is shortened around the edits. */
const CONTEXT = 160;

function shorten(text: string, first: boolean, last: boolean): string {
  const keepStart = first ? 0 : CONTEXT;
  const keepEnd = last ? 0 : CONTEXT;
  if (text.length <= keepStart + keepEnd + 40) return text;
  const head = text.slice(0, keepStart).replace(/\s+\S*$/, '');
  const tail = keepEnd ? text.slice(-keepEnd).replace(/^\S*\s+/, '') : '';
  return `${head}${head ? ' … ' : '… '}${tail}`.replace(/\s+$/, last ? '' : ' ');
}

/** Both sides of a hunk as runs of text, with the words that differ marked. */
export function wordDiff(hunk: DocHunk): { before: Segment[]; after: Segment[] } {
  if (hunk.before === null || hunk.after === null) {
    return {
      before: hunk.before === null ? [] : [{ text: hunk.before, changed: true }],
      after: hunk.after === null ? [] : [{ text: hunk.after, changed: true }],
    };
  }
  const before: Segment[] = [];
  const after: Segment[] = [];
  const parts = diffWordsWithSpace(hunk.before, hunk.after);
  parts.forEach((p, i) => {
    if (p.removed) before.push({ text: p.value, changed: true });
    else if (p.added) after.push({ text: p.value, changed: true });
    else {
      const text = shorten(p.value, i === 0, i === parts.length - 1);
      before.push({ text, changed: false });
      after.push({ text, changed: false });
    }
  });
  return { before, after };
}

/** Google's changelog and our daily check can land a few days apart. */
const MATCH_DAYS_BEFORE = 4;
const MATCH_DAYS_AFTER = 7;

/** Recorded wording changes on the pages a changelog entry links to, from around the same date. */
export function changesForStory(story: { day: string; extra: Record<string, unknown> }, changes: DocChange[]): DocChange[] {
  const urls = Array.isArray(story.extra.docUrls) ? story.extra.docUrls : [];
  if (!urls.length) return [];
  return changes.filter((c) => {
    const gap = daysBetween(story.day, c.day);
    return urls.includes(c.url) && gap >= -MATCH_DAYS_BEFORE && gap <= MATCH_DAYS_AFTER;
  });
}
