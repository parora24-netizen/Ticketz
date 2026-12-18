-- An ask closes by itself once the work it waited on is proven: every case on it (still in the suite)
-- has passed since the ask was raised, by the nightly run or by hand, and no ticket on those cases,
-- nor the ticket the ask was raised on, is still open (retest counts as open). A pass from before
-- the ask does not count: those asks were often about the case's wording, not a failure.
-- An open ask closes as "Tests passed"; an answered one keeps its owner's outcome. closed_note says why.
-- Asks without cases (plain questions) still need a person.

alter table asks drop constraint asks_outcome_check;
alter table asks add constraint asks_outcome_check check (outcome in ('edited', 'deferred', 'retired', 'manual', 'access', 'replied', 'duplicate', 'passed'));
alter table asks add column closed_note text;

-- The note goes when an ask is sent back or reopened.
create or replace function asks_clear_closed_note() returns trigger language plpgsql as $$
begin
  if new.state <> 'closed' then new.closed_note := null; end if;
  return new;
end $$;
create trigger asks_closed_note before update of state on asks for each row execute function asks_clear_closed_note();

create function close_asks_when_passed(p_cases uuid[]) returns integer
language plpgsql security definer set search_path = public as $$
declare
  n integer;
begin
  with ready as (
    select a.id
    from asks a
    where a.state in ('open', 'answered')
      and a.id in (select ask_id from ask_cases where case_id = any(p_cases))
      -- At least one case still in the suite, and each of them passed since the ask was raised.
      and exists (select 1 from ask_cases l join test_cases c on c.id = l.case_id where l.ask_id = a.id and c.retired_at is null)
      and not exists (
        select 1 from ask_cases l join test_cases c on c.id = l.case_id
        left join lateral (
          select r.result, r.recorded_at from test_runs r
          where r.case_id = c.id and r.result <> 'skipped'
          order by r.recorded_at desc limit 1) last on true
        where l.ask_id = a.id and c.retired_at is null
          and (last.result is distinct from 'passed' or last.recorded_at <= a.created_at))
      -- No open ticket on those cases, nor on the ticket the ask was raised on.
      and not exists (
        select 1 from ask_cases l join tickets t on t.case_id = l.case_id
        where l.ask_id = a.id and t.state not in ('closed', 'deferred', 'duplicate'))
      and not exists (
        select 1 from tickets t where t.id = a.ticket_id and t.state not in ('closed', 'deferred', 'duplicate'))
  )
  update asks a set
    state = 'closed', handed_from_id = null,
    outcome = case when a.state = 'open' then 'passed' else a.outcome end,
    answer = case when a.state = 'open' then coalesce(a.answer, 'Every case on it has passed since it was raised, and their tickets are closed.') else a.answer end,
    closed_note = 'Closed by itself: every case on it has passed since it was raised, and no ticket on them is open.'
  from ready where a.id = ready.id;
  get diagnostics n = row_count;
  return n;
end $$;

-- A pass is recorded.
create function close_asks_on_pass() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.result = 'passed' and exists (
      select 1 from ask_cases l join asks k on k.id = l.ask_id where l.case_id = new.case_id and k.state <> 'closed') then
    perform close_asks_when_passed(array[new.case_id]);
  end if;
  return null;
end $$;
create trigger test_runs_close_asks after insert on test_runs for each row execute function close_asks_on_pass();

-- A ticket is closed, deferred or marked duplicate.
create function close_asks_on_ticket() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  cases uuid[];
begin
  if new.state not in ('closed', 'deferred', 'duplicate') or old.state in ('closed', 'deferred', 'duplicate') then return null; end if;
  cases := array_remove(array[new.case_id] || array(select l.case_id from asks k join ask_cases l on l.ask_id = k.id where k.ticket_id = new.id and k.state <> 'closed'), null);
  if cardinality(cases) > 0 then perform close_asks_when_passed(cases); end if;
  return null;
end $$;
create trigger tickets_close_asks after update of state on tickets for each row execute function close_asks_on_ticket();

-- The asks already there.
select close_asks_when_passed(array(select distinct l.case_id from ask_cases l join asks k on k.id = l.ask_id where k.state in ('open', 'answered')));
