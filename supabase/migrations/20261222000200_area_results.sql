-- Per page: how many live cases passed, failed or were never really run, by each case's latest
-- result that is not a skip. A skip means "not tested this time", so it never hides an earlier pass
-- or failure. Used by Where we stand; one small row per page instead of every case.

create or replace function area_results()
returns table (area_id uuid, passed integer, failed integer, not_run integer)
language sql stable security invoker set search_path = public as $$
  select c.area_id,
    count(*) filter (where lr.result = 'passed')::integer,
    count(*) filter (where lr.result is not null and lr.result <> 'passed')::integer,
    count(*) filter (where lr.result is null)::integer
  from test_cases c
  left join lateral (
    select r.result from test_runs r
    where r.case_id = c.id and r.result <> 'skipped'
    order by r.recorded_at desc limit 1) lr on true
  where c.retired_at is null
  group by c.area_id
$$;
grant execute on function area_results() to authenticated;
