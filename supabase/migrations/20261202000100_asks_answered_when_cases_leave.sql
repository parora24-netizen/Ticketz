-- An open ask whose cases have all left the suite (deferred or retired on the cases themselves, not
-- through the ask) is answered by itself: Cases deferred when every case was deferred, otherwise
-- Cases retired. Whoever raised it then closes it, as with any answered ask.

create function answer_asks_when_cases_leave() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.retired_at is null or old.retired_at is not null then return null; end if;
  update asks a set state = 'answered', handed_from_id = null,
    outcome = case when exists (
        select 1 from ask_cases l join test_cases c on c.id = l.case_id
        where l.ask_id = a.id and coalesce(c.retired_as, 'retired') <> 'deferred') then 'retired' else 'deferred' end,
    answer = coalesce(a.answer, 'Every case it waited on was ' ||
      case when exists (
          select 1 from ask_cases l join test_cases c on c.id = l.case_id
          where l.ask_id = a.id and coalesce(c.retired_as, 'retired') <> 'deferred') then 'taken out of the suite' else 'deferred' end ||
      coalesce(': ' || left(new.retired_reason, 500), '') || '.')
  where a.state = 'open'
    and a.id in (select ask_id from ask_cases where case_id = new.id)
    and not exists (
      select 1 from ask_cases l join test_cases c on c.id = l.case_id
      where l.ask_id = a.id and c.retired_at is null);
  return null;
end $$;
create trigger test_cases_answer_asks_when_out after update of retired_at on test_cases
  for each row execute function answer_asks_when_cases_leave();

-- The asks already stuck that way.
update asks a set state = 'answered', handed_from_id = null,
  outcome = case when exists (
      select 1 from ask_cases l join test_cases c on c.id = l.case_id
      where l.ask_id = a.id and coalesce(c.retired_as, 'retired') <> 'deferred') then 'retired' else 'deferred' end,
  answer = coalesce(a.answer, 'Every case it waited on was ' ||
    case when exists (
        select 1 from ask_cases l join test_cases c on c.id = l.case_id
        where l.ask_id = a.id and coalesce(c.retired_as, 'retired') <> 'deferred') then 'taken out of the suite' else 'deferred' end ||
    coalesce(': ' || (select left(c.retired_reason, 500) from ask_cases l join test_cases c on c.id = l.case_id
      where l.ask_id = a.id and c.retired_reason is not null limit 1), '') || '.')
where a.state = 'open'
  and exists (select 1 from ask_cases l where l.ask_id = a.id)
  and not exists (
    select 1 from ask_cases l join test_cases c on c.id = l.case_id
    where l.ask_id = a.id and c.retired_at is null);
