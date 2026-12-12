-- The re-platform plan: engineering work outside the release (security, data loss, components,
-- performance, the database move, tenancy). Tracks by horizon (now, next, q1), one task per item,
-- each with a done-check, since the test runs do not find or close this work.

create table roadmap_tasks (
  id uuid primary key default gen_random_uuid(),
  num int generated always as identity unique,
  horizon text not null check (horizon in ('now', 'next', 'q1')),
  track text not null check (length(trim(track)) between 2 and 100),
  title text not null check (length(trim(title)) between 3 and 300),
  detail text check (length(detail) <= 5000),
  done_check text check (length(done_check) <= 1000),
  owner_id uuid references people on delete set null,
  target_on date,
  status task_status not null default 'not_started',
  first boolean not null default false,       -- do before everything else
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index roadmap_tasks_horizon on roadmap_tasks (horizon, sort);

create trigger roadmap_tasks_touch before update on roadmap_tasks for each row execute function touch_updated_at();
create trigger roadmap_tasks_change_log after insert or update or delete on roadmap_tasks for each row execute function log_change();

alter table roadmap_tasks enable row level security;
create policy roadmap_read on roadmap_tasks for select using ((select is_member()));
create policy roadmap_update on roadmap_tasks for update using ((select is_member())) with check ((select is_member()));
create policy roadmap_insert on roadmap_tasks for insert with check ((select has_role('{lead}')));
create policy roadmap_delete on roadmap_tasks for delete using ((select has_role('{lead}')));
