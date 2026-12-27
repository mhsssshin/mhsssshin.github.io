-- Player feedback from the games portal (games/feedback.js). Run once in the Supabase SQL editor.
-- The publishable (anon) key may INSERT and SELECT only: no UPDATE or DELETE policy exists,
-- so nobody can edit or wipe rows from the browser. Clean up from the dashboard if ever needed.
create table if not exists public.game_feedback (
  id         bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  game_slug  text not null check (game_slug ~ '^[a-z0-9-]{2,32}$'),
  build      text check (build is null or char_length(build) <= 16),
  kind       text not null check (kind in ('bug', 'balance', 'idea', 'praise', 'other')),
  rating     smallint check (rating between 1 and 5),
  message    text not null check (char_length(message) between 2 and 1000),
  nickname   text check (nickname is null or char_length(nickname) <= 24),
  device     text check (device in ('desktop', 'mobile'))
);
create index if not exists game_feedback_slug_time on public.game_feedback (game_slug, created_at desc);

alter table public.game_feedback enable row level security;
drop policy if exists "feedback insert" on public.game_feedback;
drop policy if exists "feedback read" on public.game_feedback;
create policy "feedback insert" on public.game_feedback for insert to anon, authenticated with check (true);
create policy "feedback read"   on public.game_feedback for select to anon, authenticated using (true);
grant insert, select on public.game_feedback to anon, authenticated;
