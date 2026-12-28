-- Owner-only feedback admin (games/feedback.html). Run once in the Supabase SQL editor, AFTER feedback_table.sql.
-- Replace CHANGE_ME with the admin password before running (only its bcrypt hash is stored; never commit it).
--   * the browser can no longer read game_feedback directly: no SELECT for anon
--   * reading and setting a status go through two functions that check the password inside the database
--   * players can only insert rows with status 'new', so nobody can plant an 'apply' row
create extension if not exists pgcrypto with schema extensions;

-- 1. status on every row: new (default) → ignore | apply | planned; done = applied in a game build
alter table public.game_feedback add column if not exists status text not null default 'new';
alter table public.game_feedback add column if not exists status_at timestamptz;
alter table public.game_feedback drop constraint if exists game_feedback_status_check;
alter table public.game_feedback add constraint game_feedback_status_check check (status in ('new', 'ignore', 'apply', 'planned', 'done'));

-- 2. no more public reads; inserts only as new
drop policy if exists "feedback read" on public.game_feedback;
drop policy if exists "feedback insert" on public.game_feedback;
create policy "feedback insert" on public.game_feedback for insert to anon, authenticated
  with check (status = 'new' and status_at is null);
revoke select, update, delete on public.game_feedback from anon, authenticated;
grant insert on public.game_feedback to anon, authenticated;

-- 3. the password hash: RLS on, no policy → unreadable from the browser
create table if not exists public.feedback_admin (id int primary key default 1 check (id = 1), pass_hash text not null);
alter table public.feedback_admin enable row level security;
revoke all on public.feedback_admin from anon, authenticated;
insert into public.feedback_admin (id, pass_hash) values (1, extensions.crypt('CHANGE_ME', extensions.gen_salt('bf', 10)))
  on conflict (id) do update set pass_hash = excluded.pass_hash;

create or replace function public.feedback_admin_ok(p_pass text) returns boolean
language plpgsql security definer set search_path = public, extensions as $$
declare h text;
begin
  select pass_hash into h from public.feedback_admin where id = 1;
  if h is null or p_pass is null or extensions.crypt(p_pass, h) <> h then
    perform pg_sleep(1);  -- slows guessing
    return false;
  end if;
  return true;
end $$;
revoke all on function public.feedback_admin_ok(text) from public, anon, authenticated;

-- 4. list: {"total": n, "rows": [...]}, newest first, optional filters
create or replace function public.feedback_admin_list(p_pass text, p_game text default null, p_kind text default null,
  p_status text default null, p_limit int default 50, p_offset int default 0) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare res json;
begin
  if not public.feedback_admin_ok(p_pass) then raise exception 'denied' using errcode = '28P01'; end if;
  select json_build_object(
    'total', (select count(*) from public.game_feedback f
              where (p_game is null or f.game_slug = p_game) and (p_kind is null or f.kind = p_kind) and (p_status is null or f.status = p_status)),
    'rows', coalesce((select json_agg(t) from (
              select * from public.game_feedback f
              where (p_game is null or f.game_slug = p_game) and (p_kind is null or f.kind = p_kind) and (p_status is null or f.status = p_status)
              order by f.created_at desc limit least(greatest(p_limit, 1), 200) offset greatest(p_offset, 0)) t), '[]'::json))
  into res;
  return res;
end $$;

-- 5. set one row's status (the only change the admin can make)
create or replace function public.feedback_admin_set_status(p_pass text, p_id bigint, p_status text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.feedback_admin_ok(p_pass) then raise exception 'denied' using errcode = '28P01'; end if;
  if p_status not in ('new', 'ignore', 'apply', 'planned', 'done') then raise exception 'bad status'; end if;
  update public.game_feedback set status = p_status, status_at = now() where id = p_id;
end $$;

-- 6. a login check for the page (true / false, no data)
create or replace function public.feedback_admin_login(p_pass text) returns boolean
language sql security definer set search_path = public, extensions as $$ select public.feedback_admin_ok(p_pass) $$;

revoke all on function public.feedback_admin_list(text, text, text, text, int, int) from public;
revoke all on function public.feedback_admin_set_status(text, bigint, text) from public;
revoke all on function public.feedback_admin_login(text) from public;
grant execute on function public.feedback_admin_list(text, text, text, text, int, int) to anon, authenticated;
grant execute on function public.feedback_admin_set_status(text, bigint, text) to anon, authenticated;
grant execute on function public.feedback_admin_login(text) to anon, authenticated;
