-- An open or answered ask raised about a ticket (asks.ticket_id) closes when that ticket is closed:
-- outcome Replied, saying the ticket was closed. Only a closed ticket closes an ask; a deferred or
-- duplicate one does not, and nothing closes an ask because time has passed.

create or replace function close_asks_when_ticket_closes() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.state <> 'closed' or old.state = 'closed' then return null; end if;
  update asks a set state = 'closed', handed_from_id = null,
    outcome = coalesce(a.outcome, 'replied'),
    answer = coalesce(a.answer, new.key || ' was closed' ||
      coalesce(' (fixed in ' || nullif(trim(new.fixed_in_build), '') || ')', '') || '.'),
    resolved_at = coalesce(a.resolved_at, now()),
    closed_at = now()
  where a.state in ('open', 'answered') and a.ticket_id = new.id;
  return null;
end $$;

drop trigger if exists tickets_close_asks_when_closed on tickets;
create trigger tickets_close_asks_when_closed after update of state on tickets
  for each row execute function close_asks_when_ticket_closes();

-- The asks already waiting on a ticket that is closed.
update asks a set state = 'closed', handed_from_id = null,
  outcome = coalesce(a.outcome, 'replied'),
  answer = coalesce(a.answer, t.key || ' was closed' ||
    coalesce(' (fixed in ' || nullif(trim(t.fixed_in_build), '') || ')', '') || '.'),
  resolved_at = coalesce(a.resolved_at, now()),
  closed_at = now()
from tickets t
where a.state in ('open', 'answered') and a.ticket_id = t.id and t.state = 'closed';
