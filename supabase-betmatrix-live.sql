create table if not exists public.betmatrix_live_snapshot (
  id smallint primary key check (id = 1),
  observed_at timestamptz not null,
  payload jsonb not null
);

alter table public.betmatrix_live_snapshot enable row level security;
revoke all on public.betmatrix_live_snapshot from public, anon, authenticated;
grant select, insert, update on public.betmatrix_live_snapshot to service_role;

create or replace function public.betmatrix_write_live_snapshot(snapshot jsonb)
returns void
language sql
security invoker
set search_path = ''
as $$
  insert into public.betmatrix_live_snapshot as current_snapshot (id, observed_at, payload)
  values (1, (snapshot->>'observedAt')::timestamptz, snapshot)
  on conflict (id) do update
    set observed_at = excluded.observed_at, payload = excluded.payload
    where current_snapshot.observed_at < excluded.observed_at;
$$;

revoke all on function public.betmatrix_write_live_snapshot(jsonb) from public, anon, authenticated;
grant execute on function public.betmatrix_write_live_snapshot(jsonb) to service_role;
