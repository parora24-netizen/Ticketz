export type OpenTicket = { area_id: string | null; case_ids: string[] }
export type HeldCase = { area_id: string; result: 'passed' | 'failed' | null }
export type Hold = { passing: number; failing: number; loose: number }

/**
 * What tickets not closed yet hold back on each page: `passing` counts cases whose latest result is a
 * pass (once each, however many tickets they have), `failing` those whose latest is not, and `loose` counts tickets with no live case on
 * their own page, which no case result can show.
 */
export function ticketHolds(tickets: OpenTicket[], cases: Map<string, HeldCase>): Map<string, Hold> {
  const out = new Map<string, Hold>()
  const at = (id: string) => { const h = out.get(id) ?? { passing: 0, failing: 0, loose: 0 }; out.set(id, h); return h }
  const seen = new Set<string>()
  for (const t of tickets) {
    const live = t.case_ids.flatMap((id) => { const c = cases.get(id); return c ? [{ id, ...c }] : [] })
    if (t.area_id && !live.some((c) => c.area_id === t.area_id)) at(t.area_id).loose++
    for (const c of live) {
      if (seen.has(c.id)) continue
      seen.add(c.id)
      if (c.result) at(c.area_id)[c.result === 'passed' ? 'passing' : 'failing']++
    }
  }
  return out
}

/** What makes up a page's Passing, line by line, so it can be read against its open and retest tickets. */
export function passingBreakdown(r: { passed: number; failed: number; not_run: number; with_ticket: number; deferred: number; failed_with_ticket: number; tickets_without_case: number }): string {
  const n = (k: number, one: string) => `${k} ${one}${k === 1 ? '' : 's'}`
  const total = r.passed + r.failed + r.not_run + r.with_ticket
  const held = r.with_ticket - r.tickets_without_case
  return [
    `${r.passed} of ${total} passing${r.tickets_without_case ? ` (${n(total - r.tickets_without_case, 'case')} + ${n(r.tickets_without_case, 'ticket')} with no case here)` : ''}`,
    ...(total === r.passed ? [] : ['Not passing:']),
    ...(r.failed ? [`• ${n(r.failed, 'case')} failed: ${r.failed_with_ticket} with an open or retest ticket, ${r.failed - r.failed_with_ticket} without`] : []),
    ...(r.not_run ? [`• ${n(r.not_run, 'case')} not run yet`] : []),
    ...(held ? [`• ${n(held, 'case')} passed but with a ticket still open or in retest`] : []),
    ...(r.tickets_without_case ? [`• ${n(r.tickets_without_case, 'open or retest ticket')} with no case here`] : []),
    ...(r.deferred ? [`${n(r.deferred, 'deferred case')} not counted`] : []),
  ].join('\n')
}

/** Passing as a whole percent, rounded down so 100% means everything passes. */
export const passingPct = (passed: number, total: number) => (total ? Math.floor((passed / total) * 100) : null)
