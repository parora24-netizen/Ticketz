export type OpenTicket = { area_id: string | null; case_ids: string[] }
export type HeldCase = { area_id: string; passing: boolean }

/**
 * What tickets not closed yet hold back on each page: `passing` counts cases whose latest result is a
 * pass (once each, however many tickets they have), and `loose` counts tickets with no live case on
 * their own page, which no case result can show.
 */
export function ticketHolds(tickets: OpenTicket[], cases: Map<string, HeldCase>): Map<string, { passing: number; loose: number }> {
  const out = new Map<string, { passing: number; loose: number }>()
  const at = (id: string) => { const h = out.get(id) ?? { passing: 0, loose: 0 }; out.set(id, h); return h }
  const seen = new Set<string>()
  for (const t of tickets) {
    const live = t.case_ids.flatMap((id) => { const c = cases.get(id); return c ? [{ id, ...c }] : [] })
    if (t.area_id && !live.some((c) => c.area_id === t.area_id)) at(t.area_id).loose++
    for (const c of live) {
      if (seen.has(c.id)) continue
      seen.add(c.id)
      if (c.passing) at(c.area_id).passing++
    }
  }
  return out
}

/** Passing as a whole percent, rounded down so 100% means everything passes. */
export const passingPct = (passed: number, total: number) => (total ? Math.floor((passed / total) * 100) : null)
