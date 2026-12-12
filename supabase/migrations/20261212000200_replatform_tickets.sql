-- Re-platform tasks get real tickets: ENG-1, ENG-2 … (their own numbering), each tied to its task.
-- They have no sprint, so they stay out of the release's boards, lists and counts.

create sequence if not exists eng_key_seq;
create or replace function next_ticket_key(prefix text) returns text
language sql as $$
  select prefix || '-' || nextval(case prefix when 'MM' then 'mm_key_seq' when 'TASK' then 'task_key_seq' when 'ENG' then 'eng_key_seq' else 'dev_key_seq' end::regclass)::text
$$;

alter table tickets add column roadmap_task_id uuid references roadmap_tasks on delete set null;
create index tickets_roadmap_task on tickets (roadmap_task_id) where roadmap_task_id is not null;

-- The ticket list carries the re-platform task a ticket belongs to.
create or replace view ticket_list with (security_invoker = on) as
select
  t.id, t.key, t.kind, t.case_id, t.title, t.description, t.severity, t.state, t.owner_id,
  t.found_in_sprint_id, t.current_sprint_id, t.fixed_in_build, t.defer_reason, t.duplicate_of,
  t.logged_on, t.created_by, t.updated_at, t.attachments, t.blocked_reason, t.blocked_at, t.defect_id,
  p.name as owner_name, c.tc_id, a.zone, a.page, a.id as area_id, t.legacy_key,
  coalesce(t.tester_id, c.tester_id) as tester_id, tp.name as tester_name, t.tester_id as own_tester_id, t.focus,
  t.blocked_ask_id, bk.key as blocked_ask,
  t.roadmap_task_id, rt.num as roadmap_num
from tickets t
left join people p on p.id = t.owner_id
left join test_cases c on c.id = t.case_id
left join areas a on a.id = coalesce(c.area_id, t.area_id)
left join people tp on tp.id = coalesce(t.tester_id, c.tester_id)
left join asks bk on bk.id = t.blocked_ask_id
left join roadmap_tasks rt on rt.id = t.roadmap_task_id;
