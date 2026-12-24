import type { TicketState } from './ticket-machine'

/** A case's latest automated and manual results that are not skips. */
export type RealResults = { tc_id: string; auto: string | null; auto_at: string | null; manual: string | null; manual_at: string | null }

const FAILING = ['failed', 'known_defect']

/**
 * Why a ticket can close by itself, or null when it cannot: every live case on it has passed since the
 * ticket was raised or last moved, and neither automation nor a tester still reports that case failing.
 * - A test issue needs the automated pass: passing by hand is what raised it.
 * - Planned work (a task) is not proven by a case passing.
 * - An automated pass on a ticket in retest is judged by its build instead (closeRetests).
 */
export function closesOnPass(t: { kind: string; state: TicketState; since: string }, cases: RealResults[]): string | null {
  if (t.kind === 'task' || !cases.length) return null
  const since = Date.parse(t.since)
  const said: string[] = []
  for (const c of cases) {
    if (FAILING.includes(c.auto ?? '') || FAILING.includes(c.manual ?? '')) return null
    const auto = c.auto === 'passed' && !!c.auto_at && Date.parse(c.auto_at) > since
    const manual = c.manual === 'passed' && !!c.manual_at && Date.parse(c.manual_at) > since
    if (t.state === 'ready_for_retest' ? !manual : t.kind === 'test_mismatch' ? !auto : !auto && !manual) return null
    said.push(`${c.tc_id} passed ${auto && manual ? 'in automation and by hand' : auto ? 'in automation' : 'by hand'} on ${(auto ? c.auto_at! : c.manual_at!).slice(0, 10)}`)
  }
  return `Closed by itself: ${said.join('; ')}. It reopens if the case fails again.`
}
