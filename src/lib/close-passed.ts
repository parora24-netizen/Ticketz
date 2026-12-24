import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { closesOnPass, type RealResults } from '@/lib/workflow/passed-tickets'
import type { TicketState } from '@/lib/workflow/ticket-machine'

const DONE = '(closed,deferred,duplicate)'
const chunks = <T,>(l: T[], n = 100) => Array.from({ length: Math.ceil(l.length / n) }, (_, i) => l.slice(i * n, i * n + n))

type Ticket = { id: string; key: string; kind: string; state: TicketState; case_id: string | null; logged_on: string }

/**
 * Closes the open tickets on these cases that a pass has settled (see closesOnPass), with a comment
 * saying why, and returns their keys. Pass the server-key client: a tester's pass closes a ticket
 * whatever stage it is at. A problem here never undoes the result that was just recorded.
 */
export async function closePassedTickets(db: SupabaseClient, caseIds: string[], actorId: string | null, dryRun = false): Promise<string[]> {
  try {
    const ids = [...new Set(caseIds)]
    if (!ids.length) return []
    const cols = 'id, key, kind, state, case_id, logged_on'
    const found = new Map<string, Ticket>()
    for (const part of chunks(ids)) {
      const [own, linked] = await Promise.all([
        db.from('tickets').select(cols).in('case_id', part).is('roadmap_task_id', null).not('state', 'in', DONE),
        db.from('ticket_cases').select(`tickets!inner(${cols}, roadmap_task_id)`).in('case_id', part).is('tickets.roadmap_task_id', null).not('tickets.state', 'in', DONE),
      ])
      if (own.error ?? linked.error) throw own.error ?? linked.error
      for (const t of [...(own.data ?? []), ...(linked.data ?? []).map((l) => l.tickets)] as unknown as Ticket[]) found.set(t.id, t)
    }
    const tickets = [...found.values()].filter((t) => t.kind !== 'task')
    if (!tickets.length) return []

    // Every case on each ticket, and when the ticket was raised or last moved.
    const casesOf = new Map(tickets.map((t) => [t.id, new Set(t.case_id ? [t.case_id] : [])]))
    const since = new Map<string, string>()
    for (const part of chunks(tickets.map((t) => t.id), 50)) {
      const [links, events] = await Promise.all([
        db.from('ticket_cases').select('ticket_id, case_id').in('ticket_id', part),
        db.from('ticket_events').select('ticket_id, from_state, to_state, at').in('ticket_id', part).order('at', { ascending: false }),
      ])
      if (links.error ?? events.error) throw links.error ?? events.error
      for (const l of links.data ?? []) casesOf.get(l.ticket_id)?.add(l.case_id)
      for (const e of events.data ?? []) if (e.from_state !== e.to_state && !since.has(e.ticket_id)) since.set(e.ticket_id, e.at)
    }

    const real = new Map<string, RealResults>()
    for (const part of chunks([...new Set([...casesOf.values()].flatMap((s) => [...s]))])) {
      const { data, error } = await db.from('case_latest').select('id, tc_id, auto_result, auto_at, manual_result, manual_at').in('id', part)
      if (error) throw error
      const skipped = (data ?? []).filter((c) => c.auto_result === 'skipped').map((c) => c.id as string)
      // A skip hides the automated result before it.
      const before = new Map<string, { result: string; recorded_at: string }>()
      for (let from = 0; skipped.length; from += 1000) {
        const runs = await db.from('test_runs').select('case_id, result, recorded_at').in('case_id', skipped).eq('kind', 'auto').neq('result', 'skipped')
          .order('recorded_at', { ascending: false }).order('id').range(from, from + 999)
        if (runs.error) throw runs.error
        for (const r of runs.data) if (!before.has(r.case_id)) before.set(r.case_id, r)
        if (runs.data.length < 1000) break
      }
      for (const c of data ?? []) {
        const b = c.auto_result === 'skipped' ? before.get(c.id) : { result: c.auto_result, recorded_at: c.auto_at }
        real.set(c.id, { tc_id: c.tc_id, auto: b?.result ?? null, auto_at: b?.recorded_at ?? null, manual: c.manual_result, manual_at: c.manual_at })
      }
    }

    const closed: string[] = []
    for (const t of tickets) {
      const live = [...casesOf.get(t.id)!].flatMap((id) => real.get(id) ?? [])
      const why = closesOnPass({ kind: t.kind, state: t.state, since: since.get(t.id) ?? `${t.logged_on}T23:59:59Z` }, live)
      if (!why) continue
      if (!dryRun) {
        // Only if it has not moved meanwhile.
        const { data, error } = await db.from('tickets').update({ state: 'closed' }).eq('id', t.id).eq('state', t.state).select('id')
        if (error || !data?.length) continue
        if (actorId) await db.from('ticket_comments').insert({ ticket_id: t.id, author_id: actorId, body: why.slice(0, 5000) })
      }
      closed.push(t.key)
    }
    return closed
  } catch (e) {
    console.error('Could not close tickets whose cases pass', e)
    return []
  }
}
