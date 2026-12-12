-- Real admin login (v1.0.3). Run once in the Supabase SQL editor, AFTER you
-- have created your admin user under Authentication → Users → Add user.
--
-- What this does:
--   * Anyone (the public app) can still SUBMIT feedback.
--   * Only the signed-in admin can READ, UPDATE or DELETE feedback.
--   * Only the signed-in admin can read/write the scheduler_state sync table.
-- Before this, anyone holding the public key could read and delete all feedback.

-- 1. Admin allow-list. RLS is on with no policies, so nobody can read or
--    change it through the API; only the SQL editor / service role can.
create table if not exists public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.admins enable row level security;
revoke all on public.admins from anon, authenticated;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;
revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated;

-- 2. Add yourself as admin. Replace the email with the one you signed up with.
insert into public.admins (user_id)
select id from auth.users where email = 'REPLACE_WITH_YOUR_ADMIN_EMAIL'
on conflict do nothing;

-- 3. feedback: public can insert; only admin can read/update/delete.
drop policy if exists "anon read feedback"   on public.feedback;
drop policy if exists "anon update feedback" on public.feedback;
drop policy if exists "anon delete feedback" on public.feedback;

drop policy if exists "admin read feedback"   on public.feedback;
drop policy if exists "admin update feedback" on public.feedback;
drop policy if exists "admin delete feedback" on public.feedback;

create policy "admin read feedback"
  on public.feedback for select to authenticated
  using (public.is_admin());
create policy "admin update feedback"
  on public.feedback for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy "admin delete feedback"
  on public.feedback for delete to authenticated
  using (public.is_admin());

revoke select, update, delete on public.feedback from anon;
grant select, update, delete on public.feedback to authenticated;
-- "anon insert feedback" (from supabase-feedback.sql) stays as is.

-- 4. scheduler_state (cloud sync): admin only.
drop policy if exists "anon read+write own row" on public.scheduler_state;
drop policy if exists "admin all scheduler_state" on public.scheduler_state;
create policy "admin all scheduler_state"
  on public.scheduler_state for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
revoke all on public.scheduler_state from anon;
grant select, insert, update on public.scheduler_state to authenticated;

-- 5. Check: this should return exactly one row with your email.
select u.email from public.admins a join auth.users u on u.id = a.user_id;

-- 6. Check: no policy below should list "anon" except "anon insert feedback".
select tablename, policyname, roles, cmd
from pg_policies
where schemaname = 'public' and tablename in ('feedback', 'scheduler_state')
order by tablename, policyname;
