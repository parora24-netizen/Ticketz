-- An open ask raised about a ticket (asks.ticket_id) is answered by itself when that ticket is closed,
-- deferred or marked a duplicate: outcome Replied, saying what happened to the ticket. Whoever raised
-- the ask then checks it and closes it, or sends it back, as with any answered ask.

create or replace function answer_asks_when_ticket_closes() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.state not in ('closed', 'deferred', 'duplicate') or old.state = new.state then return null; end if;
  update asks a set state = 'answered', handed_from_id = null, outcome = 'replied',
    answer = coalesce(a.answer, new.key || ' was ' ||
      case new.state when 'closed' then 'closed' when 'deferred' then 'deferred' else 'marked a duplicate' end ||
      coalesce(' (fixed in ' || nullif(trim(new.fixed_in_build), '') || ')', '') ||
      coalesce(': ' || left(new.defer_reason, 300), '') ||
      '. Check that this answers the ask, then close it or send it back.')
  where a.state = 'open' and a.ticket_id = new.id;
  return null;
end $$;

drop trigger if exists tickets_answer_asks_when_closed on tickets;
create trigger tickets_answer_asks_when_closed after update of state on tickets
  for each row execute function answer_asks_when_ticket_closes();

-- The asks already waiting on a ticket that is closed.
update asks a set state = 'answered', handed_from_id = null, outcome = 'replied',
  answer = coalesce(a.answer, t.key || ' was ' ||
    case t.state when 'closed' then 'closed' when 'deferred' then 'deferred' else 'marked a duplicate' end ||
    coalesce(' (fixed in ' || nullif(trim(t.fixed_in_build), '') || ')', '') ||
    '. Check that this answers the ask, then close it or send it back.')
from tickets t
where a.state = 'open' and a.ticket_id = t.id and t.state in ('closed', 'deferred', 'duplicate');
