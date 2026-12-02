/**
 * Writes AI technical paragraph summaries for new stories and an intro for each day,
 * using DeepSeek. Works only from headlines and feed excerpts.
 *
 * Runs after the fetch. Without DEEPSEEK_API_KEY it logs and exits cleanly, so the
 * site still publishes. One request per day (chunked for very busy days).
 *
 *   npm run news:summarise                       # the last 3 London days
 *   npm run news:summarise -- --days=10          # the last 10 days (backfill)
 *   npm run news:summarise -- --day=2026-11-10   # one day
 *   npm run news:summarise -- --upgrade          # regenerate summaries from older prompt versions
 *   npm run news:summarise -- --dry-run          # print the requests, call nothing
 */
import { addDays, todayInLondon } from '../src/lib/dates';
import { chatJsonWithRetry } from '../src/lib/llm/deepseek';
import {
  buildUserMessage,
  INTRO_MAX_CHARS,
  matchShortId,
  PROMPT_VERSION,
  ResponseSchema,
  sanitiseOutput,
  SUMMARY_MAX_CHARS,
  SYSTEM_PROMPT,
  toPromptItems,
} from '../src/lib/llm/prompt';
import { MIN_EDITION_STORIES } from '../src/lib/constants';
import { getStore } from '../src/lib/store';
import { truncate } from '../src/lib/text';
import type { Story, StorySummary } from '../src/lib/types';
import { flag, loadEnv } from './env';

/** Stories summarised per request; every request still sees all the day's headlines for context. */
const CHUNK = 8;

loadEnv();

async function main() {
  const dryRun = Boolean(flag('dry-run'));
  const upgrade = Boolean(flag('upgrade'));
  const apiKey = process.env.DEEPSEEK_API_KEY;
  const model = process.env.DEEPSEEK_MODEL || 'deepseek-flash';
  if (!apiKey && !dryRun) {
    console.log('DEEPSEEK_API_KEY is not set: skipping summaries.');
    return;
  }

  const store = getStore(process.env, 'write');
  const onlyDay = typeof flag('day') === 'string' ? (flag('day') as string) : null;
  const days = Number(flag('days') ?? 3);
  const sinceDay = onlyDay ?? addDays(todayInLondon(), -(Math.max(1, days) - 1));

  const [stories, summaries, digests] = await Promise.all([
    store.listStories({ sinceDay }),
    store.listSummaries(),
    store.listDigests(),
  ]);
  const summaryById = new Map(summaries.map((s) => [s.storyId, s]));
  const digestByDay = new Map(digests.map((d) => [d.day, d]));

  const byDay = new Map<string, Story[]>();
  for (const s of stories) {
    if (onlyDay && s.day !== onlyDay) continue;
    byDay.set(s.day, [...(byDay.get(s.day) ?? []), s]);
  }

  let calls = 0;
  let written = 0;
  let failedDays = 0;
  const tokens = { prompt: 0, completion: 0, cacheHit: 0 };

  for (const day of [...byDay.keys()].sort()) {
    const dayStories = byDay.get(day)!.sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));
    const missing = dayStories.filter((s) => {
      const existing = summaryById.get(s.id);
      return !existing || (upgrade && existing.promptVersion !== PROMPT_VERSION);
    });
    // Intros are rewritten when late stories arrive (or on --upgrade), but not for thin days.
    const existingDigest = digestByDay.get(day);
    const needIntro =
      dayStories.length >= MIN_EDITION_STORIES &&
      (existingDigest?.storyCount !== dayStories.length || (upgrade && existingDigest?.promptVersion !== PROMPT_VERSION));
    if (!missing.length && !needIntro) continue;

    const { items, idMap } = toPromptItems(dayStories);
    const shortIdOf = new Map([...idMap].map(([shortId, id]) => [id, shortId]));
    const toSummarise = missing.map((s) => shortIdOf.get(s.id)!);
    const chunks: string[][] = [];
    for (let i = 0; i < Math.max(toSummarise.length, 1); i += CHUNK) chunks.push(toSummarise.slice(i, i + CHUNK));

    console.log(`${day}: ${dayStories.length} stories, ${missing.length} to summarise${needIntro ? ', intro to write' : ''}`);

    for (const [i, chunk] of chunks.entries()) {
      const writeIntro = needIntro && i === 0;
      if (!chunk.length && !writeIntro) continue;
      const user = buildUserMessage(day, items, chunk, writeIntro);
      if (dryRun) {
        console.log(`  request ${i + 1}: ${user.length} chars, ${chunk.length} summaries, intro=${writeIntro}`);
        if (i === 0 && day === [...byDay.keys()].sort()[0]) console.log(`\n--- system ---\n${SYSTEM_PROMPT}\n--- user ---\n${user.slice(0, 1500)}…\n`);
        continue;
      }

      try {
        const requestChunk = async (ids: string[], includeIntro: boolean) => {
          calls++;
          const msg = buildUserMessage(day, items, ids, includeIntro);
          const result = await chatJsonWithRetry({
            apiKey: apiKey!,
            model,
            messages: [
              { role: 'system', content: SYSTEM_PROMPT },
              { role: 'user', content: msg },
            ],
          });
          tokens.prompt += result.usage.promptTokens;
          tokens.completion += result.usage.completionTokens;
          tokens.cacheHit += result.usage.cacheHitTokens;

          const parsed = ResponseSchema.safeParse(result.json);
          if (!parsed.success) throw new Error(`Unexpected response shape: ${parsed.error.message.slice(0, 200)}`);
          const now = new Date().toISOString();
          const wanted = new Set(ids);
          const matched = new Map<string, StorySummary>();
          for (const s of parsed.data.summaries) {
            const key = matchShortId(s.id, wanted);
            if (!key || !s.summary.trim()) continue;
            matched.set(key, {
              storyId: idMap.get(key)!,
              summary: truncate(sanitiseOutput(s.summary), SUMMARY_MAX_CHARS),
              model: result.model,
              promptVersion: PROMPT_VERSION,
              createdAt: now,
            });
          }
          const rows = [...matched.values()];
          if (rows.length) await store.upsertSummaries(rows);
          written += rows.length;

          if (includeIntro) {
            const intro = parsed.data.intro ? sanitiseOutput(parsed.data.intro) : '';
            if (intro) {
              await store.upsertDigest({
                day,
                intro: truncate(intro, INTRO_MAX_CHARS),
                storyCount: dayStories.length,
                model: result.model,
                promptVersion: PROMPT_VERSION,
                createdAt: now,
              });
            } else {
              console.warn('  intro missing from the response');
            }
          }
          return {
            missingIds: ids.filter((id) => !matched.has(id)),
            rawCount: parsed.data.summaries.length,
            rawKeys: typeof result.json === 'object' && result.json ? Object.keys(result.json as object) : [],
          };
        };

        let { missingIds, rawCount, rawKeys } = await requestChunk(chunk, writeIntro);
        if (missingIds.length) {
          console.warn(
            `  ${missingIds.length} summaries missing (got ${rawCount}, keys=${rawKeys.join(',')}); retrying missing IDs…`,
          );
          ({ missingIds } = await requestChunk(missingIds, false));
          if (missingIds.length) {
            console.warn(`  ${missingIds.length} summaries still missing after retry: ${missingIds.join(', ')}`);
          }
        }
      } catch (err) {
        failedDays++;
        console.warn(`::warning title=Summaries failed::${day}: ${(err as Error).message}`);
        break; // move on to the next day
      }
    }
  }

  if (dryRun) return;
  console.log(
    `\n${written} summaries written in ${calls} request(s) with ${model}. ` +
      `Tokens: ${tokens.prompt} in (${tokens.cacheHit} cached), ${tokens.completion} out.` +
      (failedDays ? ` ${failedDays} day(s) failed.` : ''),
  );
}

main().catch((err) => {
  // Summaries are optional: report, but don't fail the pipeline.
  console.error(`::warning title=Summaries skipped::${(err as Error).message}`);
});
