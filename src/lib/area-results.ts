import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAll } from '@/lib/data'
import { ticketHolds, type HeldCase, type OpenTicket } from '@/lib/ticket-holds'

/**
 * with_ticket: cases that pass but have a ticket not closed yet, plus such tickets with no case on the
 * page (tickets_without_case). failed_with_ticket: how many of the failed cases have one.
 */
export type AreaResult = { area_id: string; passed: number; failed: number; not_run: number; with_ticket: number; deferred: number; failed_with_ticket: number; tickets_without_case: number }

const SETTLED = ['closed', 'deferred', 'duplicate']

/**
 * Per page: live cases by latest real result, with deferred cases taken out of failed and not run.
 * A case is deferred when it has not passed, has a deferred ticket and has no ticket still open.
 * One that passes stays passed. Few live cases have a deferred ticket, so the lookups stay small.
 * A page's open and retest tickets then hold it back (see ticketHolds), so none reads 100% with one.
 */
export async function loadAreaResults(db: SupabaseClient): Promise<AreaResult[]> {
  const [{ data: rows, error }, { data: own, error: e1 }, { data: linked, error: e2 }, openWork] = await Promise.all([
    db.rpc('area_results'),
    db.from('test_cases').select('id, area_id, tickets!tickets_case_id_fkey!inner(state)').is('retired_at', null).eq('tickets.state', 'deferred'),
    db.from('test_cases').select('id, area_id, ticket_cases!inner(tickets!inner(state))').is('retired_at', null).eq('ticket_cases.tickets.state', 'deferred'),
    loadOpenWork(db),
  ])
  const failure = error ?? e1 ?? e2
  if (failure) throw new Error(`Could not count results: ${failure.message}`)
  const results = ((rows ?? []) as Omit<AreaResult, 'with_ticket' | 'deferred' | 'failed_with_ticket' | 'tickets_without_case'>[]).map((r) => ({ ...r, with_ticket: 0, deferred: 0, failed_with_ticket: 0, tickets_without_case: 0 }))
  const byArea = new Map(results.map((r) => [r.area_id, r]))

  const cases = new Map([...(own ?? []), ...(linked ?? [])].map((c) => [c.id as string, c.area_id as string]))
  await Promise.all([...cases].map(async ([id, areaId]) => {
    const [a, b, latest] = await Promise.all([
      db.from('tickets').select('state').eq('case_id', id),
      db.from('ticket_cases').select('tickets!inner(state)').eq('case_id', id),
      db.from('test_runs').select('result').eq('case_id', id).neq('result', 'skipped').order('recorded_at', { ascending: false }).limit(1),
    ])
    const bad = a.error ?? b.error ?? latest.error
    if (bad) throw new Error(`Could not count results: ${bad.message}`)
    const states = [...(a.data ?? []).map((t) => t.state as string), ...(b.data ?? []).map((l) => (l.tickets as unknown as { state: string }).state)]
    const result = latest.data?.[0]?.result as string | undefined
    const row = byArea.get(areaId)
    if (!row || result === 'passed' || states.some((s) => !SETTLED.includes(s))) return
    if (result) row.failed--
    else row.not_run--
    row.deferred++
  }))

  for (const [areaId, h] of ticketHolds(...openWork)) {
    let row = byArea.get(areaId)
    if (!row) { row = { area_id: areaId, passed: 0, failed: 0, not_run: 0, with_ticket: 0, deferred: 0, failed_with_ticket: 0, tickets_without_case: 0 }; byArea.set(areaId, row); results.push(row) }
    row.passed -= h.passing
    row.with_ticket += h.passing + h.loose
    row.failed_with_ticket = h.failing
    row.tickets_without_case = h.loose
  }
  return results
}

/** Tickets not closed yet, with their live cases and whether each case's latest real result is a pass. */
async function loadOpenWork(db: SupabaseClient): Promise<[OpenTicket[], Map<string, HeldCase>]> {
  const open = await fetchAll<{ id: string; area_id: string | null; case_id: string | null }>((from, to) =>
    db.from('ticket_list').select('id, area_id, case_id').is('roadmap_task_id', null).not('state', 'in', `(${SETTLED.join(',')})`).order('id').range(from, to))
  const chunks = <T,>(list: T[]) => Array.from({ length: Math.ceil(list.length / 100) }, (_, i) => list.slice(i * 100, i * 100 + 100))
  const links = (await Promise.all(chunks(open.map((t) => t.id)).map((ids) =>
    fetchAll<{ ticket_id: string; case_id: string }>((from, to) => db.from('ticket_cases').select('ticket_id, case_id').in('ticket_id', ids).order('ticket_id').order('case_id').range(from, to))))).flat()
  const tickets = open.map((t) => ({ area_id: t.area_id, case_ids: [...new Set([t.case_id, ...links.filter((l) => l.ticket_id === t.id).map((l) => l.case_id)].filter((x): x is string => !!x))] }))

  type Latest = { id: string; area_id: string; auto_result: string | null; auto_at: string | null; manual_result: string | null; manual_at: string | null }
  // At most 100 rows a call, so no paging.
  const latest = (await Promise.all(chunks([...new Set(tickets.flatMap((t) => t.case_ids))]).map(async (ids) => {
    const { data, error } = await db.from('case_latest').select('id, area_id, auto_result, auto_at, manual_result, manual_at').in('id', ids)
    if (error) throw new Error(`Could not count results: ${error.message}`)
    return data as Latest[]
  }))).flat()
  // A skip hides an earlier real result, so those cases are looked up further back, together.
  const skipped = latest.filter((c) => c.auto_result === 'skipped' || c.manual_result === 'skipped').map((c) => c.id)
  const real = new Map<string, string>()
  for (const ids of chunks(skipped)) {
    for (let from = 0; ; from += 1000) {
      const { data, error } = await db.from('test_runs').select('case_id, result').in('case_id', ids).neq('result', 'skipped')
        .order('recorded_at', { ascending: false }).order('id').range(from, from + 999)
      if (error) throw new Error(`Could not count results: ${error.message}`)
      for (const r of data) if (!real.has(r.case_id)) real.set(r.case_id, r.result)
      if (data.length < 1000) break
    }
  }
  const looked = new Set(skipped)
  const cases = latest.map((c): [string, HeldCase] => {
    const result = looked.has(c.id) ? real.get(c.id) : (c.auto_at ?? '') > (c.manual_at ?? '') ? c.auto_result : c.manual_result
    return [c.id, { area_id: c.area_id, result: result ? (result === 'passed' ? 'passed' : 'failed') : null }]
  })
  return [tickets, new Map(cases)]
}
