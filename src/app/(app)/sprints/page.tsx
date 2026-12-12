import Link from '@/components/link'
import { workingDaysBetween } from '@/lib/schedule'
import { Flash } from '@/components/flash'
import { SprintsGrid } from '@/components/grid/list-grids'
import { Tabs, nowSprints, sprintTabs } from '@/components/tabs'
import { PageHeader } from '@/components/ui'
import { runningSprints, fmtDate, isEarlierSprint, loadAreas, loadPeople, loadSprintAreas, loadSprints, loadHolidays, fetchAll } from '@/lib/data'
import { createClient } from '@/lib/supabase/server'


export default async function SprintsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams
  // Only the columns the counts need: reading whole cases and tickets made this page slow.
  const db = await createClient()
  type LightCase = { area_id: string; manual_result: string | null; auto_result: string | null }
  type LightTicket = { current_sprint_id: string | null; state: string; zone: string | null; page: string | null; case_id: string | null; blocked_reason: string | null }
  const [sprints, areas, sprintAreas, cases, tickets, holidays, people, { data: openAsks }] = await Promise.all([loadSprints(), loadAreas(), loadSprintAreas(),
    fetchAll<LightCase>((from, to) => db.from('case_latest').select('area_id, manual_result, auto_result').order('id').range(from, to)),
    fetchAll<LightTicket>((from, to) => db.from('ticket_list').select('current_sprint_id, state, zone, page, case_id, blocked_reason').order('id').range(from, to)),
    loadHolidays(), loadPeople(),
    db.from('asks').select('key, ask_cases(test_cases(area_id))').eq('state', 'open')])
  // T1 and F1 are history: one click away, not in the list.
  const showEarlier = sp.earlier === '1'
  const running = runningSprints(sprints)
  const off = new Set(holidays.map((h) => h.day))
  const areaById = new Map(areas.map((a) => [a.id, a]))
  const pagesInZone = (zone: string) => areas.filter((a) => a.zone === zone).length
  const casesByArea = new Map<string, number>()
  const testedByArea = new Map<string, number>()
  for (const c of cases) {
    casesByArea.set(c.area_id, (casesByArea.get(c.area_id) ?? 0) + 1)
    if (c.manual_result || c.auto_result) testedByArea.set(c.area_id, (testedByArea.get(c.area_id) ?? 0) + 1)
  }
  const rows = sprints.filter((s) => showEarlier || !isEarlierSprint(s)).map((s) => {
    const ids = sprintAreas.filter((x) => x.sprint_id === s.id).map((x) => x.area_id)
    const own = tickets.filter((t) => t.current_sprint_id === s.id)
    const open = own.filter((t) => !['closed', 'deferred', 'duplicate'].includes(t.state))
    // A sprint covers the pages the plan gives it; an older fix sprint without any, wherever its tickets are.
    const planned = ids.map((id) => areaById.get(id)).filter((a) => !!a && a.in_release !== false).map((a) => ({ zone: a!.zone, page: a!.page }))
    const spots = planned.length || s.kind !== 'fix' ? planned : own.filter((t) => t.zone).map((t) => ({ zone: t.zone!, page: t.page! }))
    const zones = [...new Set(spots.map((x) => x.zone))]
    // Pages are always named; a zone covered in full says so after them.
    const pageText = zones.map((z) => {
      const pages = [...new Set(spots.filter((x) => x.zone === z).map((x) => x.page))]
      const list = pages.join(', ') + (planned.length > 0 && pages.length > 1 && pages.length === pagesInZone(z) ? ` (all ${pages.length})` : '')
      return zones.length > 1 ? `${z}: ${list}` : list
    }).join(' · ')
    // A fix sprint's cases are the ones behind its tickets; its progress is tickets resolved.
    const fixCases = new Set(own.map((t) => t.case_id).filter(Boolean)).size
    return {
      id: s.id,
      name: s.name,
      kind: { triage: 'Triage', test: 'Test', fix: 'Fix', regression: 'Regression' }[s.kind],
      tickets: open.length,
      starts_on: s.starts_on,
      dates: `${fmtDate(s.starts_on)} to ${fmtDate(s.ends_on)}`,
      days: workingDaysBetween(s.starts_on, s.ends_on, off),
      zones: zones.join(', '),
      pages: pageText,
      cases: s.kind === 'fix' ? fixCases : ids.reduce((sum, id) => sum + (casesByArea.get(id) ?? 0), 0),
      done: s.kind === 'fix' ? own.length - open.length : ids.reduce((sum, id) => sum + (testedByArea.get(id) ?? 0), 0),
      of: s.kind === 'fix' ? own.length : ids.reduce((sum, id) => sum + (casesByArea.get(id) ?? 0), 0),
      empty: s.kind === 'triage' ? 'Ticket triage' : 'No pages yet',
      status: s.status === 'active' ? 'Running' : s.status === 'closed' ? 'Closed' : 'Planned',
      current: running.some((r) => r.id === s.id),
    }
  })

  // Tracks: every sprint still open, side by side. Tests run every night across all pages, so the
  // sprints fill in parallel; each keeps its scope and its target date, and closes when it is done.
  const todayIso = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)
  const OPEN = ['new', 'triaged', 'in_fix', 'reopened']
  const tracks = sprints.filter((s) => s.status !== 'closed' && !isEarlierSprint(s)).sort((a, b) => a.starts_on.localeCompare(b.starts_on)).map((s) => {
    const areaIds = new Set(sprintAreas.filter((x) => x.sprint_id === s.id).map((x) => x.area_id))
    const own = tickets.filter((t) => t.current_sprint_id === s.id)
    const asksHere = (openAsks ?? []).filter((a) => ((a.ask_cases ?? []) as unknown as { test_cases: { area_id: string } | { area_id: string }[] | null }[])
      .some((l) => { const c = Array.isArray(l.test_cases) ? l.test_cases[0] : l.test_cases; return !!c && areaIds.has(c.area_id) })).length
    const days = Math.round((Date.parse(s.ends_on) - Date.parse(todayIso)) / 864e5)
    return {
      s, owner: people.find((p) => p.id === s.owner_id)?.name ?? null, days,
      open: own.filter((t) => OPEN.includes(t.state)).length,
      inFix: own.filter((t) => t.state === 'in_fix').length,
      retest: own.filter((t) => t.state === 'ready_for_retest').length,
      blocked: own.filter((t) => OPEN.includes(t.state) && t.blocked_reason).length,
      asks: asksHere,
    }
  })

  return (
    <>
      <Tabs items={sprintTabs(nowSprints(sprints, running))} active="all" />
      {tracks.length > 0 && (
        <section aria-label="Tracks" className="mb-4">
          <h2 className="label mb-2">Tracks: every open sprint, side by side</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {tracks.map((t) => {
              const late = t.days < 0
              return (
                <Link key={t.s.id} href={`/sprints/${t.s.id}`} className={`card block p-3 hover:border-[var(--navy)] ${late ? 'border-l-4 border-l-[var(--crit)]' : ''}`}>
                  <div className="flex items-baseline justify-between gap-2">
                    <b className="text-[14px] text-[var(--navy-ink)]">{t.s.name}</b>
                    <span className={`text-[12px] tabular-nums ${late ? 'font-semibold text-[var(--crit)]' : t.days <= 2 ? 'text-[var(--warn)]' : 'text-[var(--muted)]'}`}>
                      {late ? `${-t.days} day${t.days === -1 ? '' : 's'} late` : t.days === 0 ? 'due today' : `${t.days} day${t.days === 1 ? '' : 's'} left`} · {fmtDate(t.s.ends_on)}
                    </span>
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-[12px] text-[var(--muted)]">{t.s.goal ?? ''}{t.owner ? ` · ${t.owner}` : ''}</p>
                  <dl className="mt-2 grid grid-cols-5 gap-1 text-center text-[11px]">
                    {([['Open', t.open, ''], ['In fix', t.inFix, ''], ['Retest', t.retest, ''], ['Blocked', t.blocked, t.blocked ? 'text-[var(--warn)]' : ''], ['Asks', t.asks, '']] as const).map(([k, v, c]) => (
                      <div key={k}><dd className={`text-[16px] font-semibold tabular-nums ${c}`}>{v}</dd><dt className="text-[var(--muted)]">{k}</dt></div>
                    ))}
                  </dl>
                </Link>
              )
            })}
          </div>
        </section>
      )}
      <PageHeader sub={<>Each sprint&apos;s dates and pages are planned on <Link href="/release/plan" className="text-[var(--accent)] hover:underline">Release › Plan</Link>.</>} />
      <Flash error={sp.error} ok={sp.ok} />
      <SprintsGrid rows={rows} />
      <p className="mt-3 text-[12.5px]"><Link href={showEarlier ? '/sprints' : '/sprints?earlier=1'} className="text-[var(--accent)] hover:underline">{showEarlier ? 'Hide earlier sprints' : 'Earlier sprints (T1, F1)'}</Link></p>
    </>
  )
}
