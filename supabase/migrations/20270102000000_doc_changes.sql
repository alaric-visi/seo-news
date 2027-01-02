-- Wording changes in Google's Search documentation.
-- Run once in the Supabase SQL editor (or `supabase db push`). Until it is run, the
-- docs step of the daily Action logs a warning and the site shows no changes.

-- The latest text of each documentation page, kept only to compare against. Not public.
create table public.doc_pages (
  url         text primary key,
  title       text not null,
  content     text not null,
  hash        text not null,
  updated_at  timestamptz not null
);

-- One row per page per change, with the paragraphs before and after.
create table public.doc_changes (
  -- Hash of the URL and both versions, so a re-run can't record the same change twice.
  id           text primary key,
  url          text not null,
  title        text not null,
  detected_at  timestamptz not null,
  -- Calendar day in Europe/London.
  day          date not null,
  -- [{ "section": text|null, "before": text|null, "after": text|null }]
  hunks        jsonb not null
);

create index doc_changes_day_idx on public.doc_changes (day desc);

alter table public.doc_pages   enable row level security;
alter table public.doc_changes enable row level security;

create policy "Public read" on public.doc_changes for select to anon, authenticated using (true);
-- doc_pages: no policy, so only the secret key can read or write it.
