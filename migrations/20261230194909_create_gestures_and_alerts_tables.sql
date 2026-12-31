-- create gestures and alerts tables

-- ───────────────────────────────────────────────
-- gestures
-- ───────────────────────────────────────────────
create table public.gestures (
  id         bigint generated always as identity primary key,
  owner      text not null default auth.uid() references auth."user"(id) on delete cascade,
  phrase     text not null,
  is_urgent  boolean not null default false,
  samples    jsonb not null default '[]',
  created_at timestamptz not null default now()
);

create index gestures_owner_idx on public.gestures (owner);

alter table public.gestures enable row level security;

create policy "gestures_select_own" on public.gestures for select
  to authenticated using ((select auth.uid()) = owner);
create policy "gestures_insert_own" on public.gestures for insert
  to authenticated with check ((select auth.uid()) = owner);
create policy "gestures_update_own" on public.gestures for update
  to authenticated using ((select auth.uid()) = owner)
  with check ((select auth.uid()) = owner);
create policy "gestures_delete_own" on public.gestures for delete
  to authenticated using ((select auth.uid()) = owner);

grant select, insert, update, delete on public.gestures to authenticated;

-- ───────────────────────────────────────────────
-- alerts
-- ───────────────────────────────────────────────
create table public.alerts (
  id              bigint generated always as identity primary key,
  owner           text not null default auth.uid() references auth."user"(id) on delete cascade,
  phrase          text not null,
  is_urgent       boolean not null default false,
  created_at      timestamptz not null default now(),
  acknowledged_at timestamptz        -- nullable: null means not yet acknowledged
);

create index alerts_owner_idx on public.alerts (owner);

alter table public.alerts enable row level security;

create policy "alerts_select_own" on public.alerts for select
  to authenticated using ((select auth.uid()) = owner);
create policy "alerts_insert_own" on public.alerts for insert
  to authenticated with check ((select auth.uid()) = owner);
create policy "alerts_update_own" on public.alerts for update
  to authenticated using ((select auth.uid()) = owner)
  with check ((select auth.uid()) = owner);
create policy "alerts_delete_own" on public.alerts for delete
  to authenticated using ((select auth.uid()) = owner);

grant select, insert, update, delete on public.alerts to authenticated;
