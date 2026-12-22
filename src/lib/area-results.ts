import type { SupabaseClient } from '@supabase/supabase-js'

export type AreaResult = { area_id: string; passed: number; failed: number; not_run: number; deferred: number }

const SETTLED = ['closed', 'deferred', 'duplicate']

/**
 * Per page: live cases by latest real result, with deferred cases taken out of failed and not run.
 * A case is deferred when it has not passed, has a deferred ticket and has no ticket still open.
 * One that passes stays passed. Few live cases have a deferred ticket, so the lookups stay small.
 */
export async function loadAreaResults(db: SupabaseClient): Promise<AreaResult[]> {
  const [{ data: rows, error }, { data: own, error: e1 }, { data: linked, error: e2 }] = await Promise.all([
    db.rpc('area_results'),
    db.from('test_cases').select('id, area_id, tickets!tickets_case_id_fkey!inner(state)').is('retired_at', null).eq('tickets.state', 'deferred'),
    db.from('test_cases').select('id, area_id, ticket_cases!inner(tickets!inner(state))').is('retired_at', null).eq('ticket_cases.tickets.state', 'deferred'),
  ])
  const failure = error ?? e1 ?? e2
  if (failure) throw new Error(`Could not count results: ${failure.message}`)
  const results = ((rows ?? []) as Omit<AreaResult, 'deferred'>[]).map((r) => ({ ...r, deferred: 0 }))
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
  return results
}
