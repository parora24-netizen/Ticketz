-- Where we stand: a line on what works well and a line on the gaps, for each zone (area_id null)
-- and each page. The numbers say how much is tested and fixed; these say how it feels to use.
-- Any team member writes them; the page's owner is asked to. change_log keeps every earlier version.

create table quality_notes (
  id uuid primary key default gen_random_uuid(),
  zone text not null check (length(trim(zone)) between 1 and 100),
  area_id uuid references areas on delete cascade,
  working text check (length(working) <= 1000),
  gaps text check (length(gaps) <= 1000),
  updated_by uuid references people on delete set null,
  updated_at timestamptz not null default now()
);
create unique index quality_notes_one on quality_notes (zone, coalesce(area_id, '00000000-0000-0000-0000-000000000000'::uuid));

create function quality_notes_stamp() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  new.updated_by := coalesce(current_person_id(), new.updated_by);
  return new;
end $$;
create trigger quality_notes_stamp before insert or update on quality_notes for each row execute function quality_notes_stamp();
create trigger quality_notes_change_log after insert or update or delete on quality_notes for each row execute function log_change();

alter table quality_notes enable row level security;
create policy quality_notes_read on quality_notes for select using ((select is_member()));
create policy quality_notes_insert on quality_notes for insert with check ((select is_member()));
create policy quality_notes_update on quality_notes for update using ((select is_member())) with check ((select is_member()));
