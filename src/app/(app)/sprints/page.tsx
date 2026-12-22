import Link from '@/components/link'
import { workingDaysBetween } from '@/lib/schedule'
import { Flash } from '@/components/flash'
import { SprintsGrid } from '@/components/grid/list-grids'
import { Tabs, openSprintTabs } from '@/components/tabs'
import { PageHeader } from '@/components/ui'
import { runningSprints, fmtDate, isEarlierSprint, loadAreas, loadPeople, loadSprintAreas, loadSprints, loadHolidays, fetchAll } from '@/lib/data'
import { createClient } from '@/lib/supabase/server'
import { TRACK_HUES } from './hues'


export default async function SprintsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams
  // Only the columns the counts need: reading whole cases and tickets made this page slow.
  const db = await createClient()
  type LightCase = { area_id: string; manual_result: string | null; auto_result: string | null }
  type LightTicket = { current_sprint_id: string | null; state: string; zone: string | null; page: string | null; case_id: string | null; blocked_reason: string | null }
  const [sprints, areas, sprintAreas, cases, tickets, holidays, people, { data: openAsks }, { data: noteRows }] = await Promise.all([loadSprints(), loadAreas(), loadSprintAreas(),
    fetchAll<LightCase>((from, to) => db.from('case_latest').select('area_id, manual_result, auto_result').order('id').range(from, to)),
    fetchAll<LightTicket>((from, to) => db.from('ticket_list').select('current_sprint_id, state, zone, page, case_id, blocked_reason').order('id').range(from, to)),
    loadHolidays(), loadPeople(),
    db.from('asks').select('key, ask_cases(test_cases(area_id))').eq('state', 'open'),
    db.from('quality_notes').select('area_id, working, gaps').not('area_id', 'is', null)])
  const notedAreas = new Set((noteRows ?? []).filter((n) => n.working || n.gaps).map((n) => n.area_id as string))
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

  // Tracks: the fix sprints side by side, closed ones included (S1 stays as the finished mark to beat).
  // Tests run every night across all pages, so the sprints fill in parallel; each keeps its scope and
  // its target date. The regression sprint is left out for now.
  const todayIso = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)
  const OPEN = ['new', 'triaged', 'in_fix', 'reopened']
  const DONE = ['closed', 'deferred', 'duplicate']
  const tracks = sprints.filter((s) => s.kind === 'fix' && !isEarlierSprint(s)).sort((a, b) => a.starts_on.localeCompare(b.starts_on)).map((s, i) => {
    const areaIds = new Set(sprintAreas.filter((x) => x.sprint_id === s.id).map((x) => x.area_id))
    const own = tickets.filter((t) => t.current_sprint_id === s.id)
    const asksHere = s.status === 'closed' ? 0 : (openAsks ?? []).filter((a) => ((a.ask_cases ?? []) as unknown as { test_cases: { area_id: string } | { area_id: string }[] | null }[])
      .some((l) => { const c = Array.isArray(l.test_cases) ? l.test_cases[0] : l.test_cases; return !!c && areaIds.has(c.area_id) })).length
    const days = Math.round((Date.parse(s.ends_on) - Date.parse(todayIso)) / 864e5)
    const done = own.filter((t) => DONE.includes(t.state)).length
    const blocked = own.filter((t) => OPEN.includes(t.state) && t.blocked_reason).length
    return {
      s, owner: people.find((p) => p.id === s.owner_id)?.name ?? null, days, hue: TRACK_HUES[i % TRACK_HUES.length],
      total: own.length, done, pct: own.length ? Math.round((done / own.length) * 100) : 0,
      retest: own.filter((t) => t.state === 'ready_for_retest').length,
      inFix: own.filter((t) => t.state === 'in_fix' && !t.blocked_reason).length,
      open: own.filter((t) => OPEN.includes(t.state) && t.state !== 'in_fix' && !t.blocked_reason).length,
      blocked,
      asks: asksHere,
      pages: [...areaIds].filter((id) => areaById.get(id)?.in_release !== false).length,
      noted: [...areaIds].filter((id) => areaById.get(id)?.in_release !== false && notedAreas.has(id)).length,
    }
  })
  const allTotal = tracks.reduce((n, t) => n + t.total, 0)
  const allDone = tracks.reduce((n, t) => n + t.done, 0)

  return (
    <>
      <Tabs items={openSprintTabs(sprints)} active="all" />
      {tracks.length > 0 && (
        <section aria-label="Tracks" className="mb-5">
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="label">Tracks: the sprints side by side</h2>
            <span className="text-[12px] text-[var(--muted)]"><b className="tabular-nums text-[var(--navy-ink)]">{allDone}</b> of <span className="tabular-nums">{allTotal}</span> tickets done across them · <b className="tabular-nums text-[var(--good)]">{allTotal ? Math.round((allDone / allTotal) * 100) : 0}%</b></span>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 2xl:grid-cols-4">
            {tracks.map((t) => <TrackTile key={t.s.id} t={t} />)}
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

const SEGMENTS = [
  { key: 'done', label: 'Done', color: '#16a34a' },
  { key: 'retest', label: 'Retest', color: '#0d9488' },
  { key: 'inFix', label: 'In fix', color: '#2563eb' },
  { key: 'open', label: 'Open', color: '#f59e0b' },
  { key: 'blocked', label: 'Blocked', color: '#dc2626' },
] as const

type TrackView = {
  s: { id: string; name: string; status: string; goal: string | null; starts_on: string; ends_on: string }
  owner: string | null; days: number; hue: (typeof TRACK_HUES)[number]
  total: number; done: number; pct: number; retest: number; inFix: number; open: number; blocked: number; asks: number; pages: number; noted: number
}

function TrackTile({ t }: { t: TrackView }) {
  const closed = t.s.status === 'closed'
  const late = !closed && t.days < 0
  const when = closed ? `Ended ${fmtDate(t.s.ends_on)}` : late ? `${-t.days} day${t.days === -1 ? '' : 's'} late` : t.days === 0 ? 'Due today' : `${t.days} day${t.days === 1 ? '' : 's'} left`
  const initials = (t.owner ?? '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase()
  const ring = `conic-gradient(${t.hue.main} ${t.pct * 3.6}deg, ${t.hue.soft} 0deg)`
  return (
    <div className="overflow-hidden rounded-[4px] border border-[var(--line)] bg-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-md" style={{ borderTop: `4px solid ${t.hue.main}` }}>
    <Link href={`/sprints/${t.s.id}`} className="group block">
      <div className="flex items-start gap-3 px-3.5 pt-3 pb-2.5" style={{ background: `linear-gradient(135deg, ${t.hue.soft}, #ffffff 70%)` }}>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <b className="heading text-[20px] leading-none" style={{ color: t.hue.deep }}>{t.s.name}</b>
            <span className="rounded-full px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide" style={closed ? { background: '#dcfce7', color: '#166534' } : { background: t.hue.main, color: '#fff' }}>{closed ? '✓ Closed' : t.s.status === 'active' ? 'Running' : 'Planned'}</span>
          </div>
          <p className="mt-1 line-clamp-2 text-[12px] text-[var(--ink-2)]">{t.s.goal ?? ''}</p>
        </div>
        <div className="grid size-[58px] shrink-0 place-items-center rounded-full" style={{ background: ring }} aria-label={`${t.pct}% complete`}>
          <div className="grid size-[44px] place-items-center rounded-full bg-white">
            <span className="text-[14px] font-bold tabular-nums" style={{ color: t.hue.deep }}>{t.pct}%</span>
          </div>
        </div>
      </div>
      <div className="space-y-2.5 px-3.5 pt-1 pb-3">
        <div className="flex items-center justify-between gap-2 text-[12px]">
          <span className="flex items-center gap-1.5">
            <span className="grid size-6 place-items-center rounded-full text-[10px] font-bold text-white" style={{ background: t.hue.main }}>{initials}</span>
            <span><span className="text-[var(--muted)]">Owner </span><b className="text-[var(--ink)]">{t.owner ?? 'No one'}</b></span>
          </span>
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${closed ? 'bg-[var(--good-soft)] text-[var(--good)]' : late ? 'bg-[var(--crit-soft)] text-[var(--crit)]' : t.days <= 3 ? 'bg-[var(--warn-soft)] text-[var(--warn)]' : 'bg-[var(--row)] text-[var(--ink-2)]'}`}>{when}</span>
        </div>
        <div>
          <div className="mb-1 flex justify-between text-[11px] text-[var(--muted)]">
            <span><b className="tabular-nums text-[var(--ink)]">{t.done}</b> of <span className="tabular-nums">{t.total}</span> tickets done</span>
            <span className="tabular-nums">{fmtDate(t.s.starts_on)} → {fmtDate(t.s.ends_on)}</span>
          </div>
          <div className="flex h-2.5 overflow-hidden rounded-full bg-[var(--row)]">
            {SEGMENTS.map((g) => t[g.key] > 0 && <span key={g.key} title={`${g.label}: ${t[g.key]}`} style={{ width: `${(t[g.key] / Math.max(t.total, 1)) * 100}%`, background: g.color }} />)}
          </div>
        </div>
        <dl className="grid grid-cols-5 gap-1 text-center">
          {SEGMENTS.slice(1).map((g) => (
            <div key={g.key} className="rounded-[3px] py-1" style={{ background: t[g.key] ? `${g.color}14` : 'var(--row)' }}>
              <dd className="text-[15px] font-bold tabular-nums" style={{ color: t[g.key] ? g.color : 'var(--faint)' }}>{t[g.key]}</dd>
              <dt className="text-[10.5px] text-[var(--muted)]">{g.label}</dt>
            </div>
          ))}
          <div className="rounded-[3px] py-1" style={{ background: t.asks ? '#7c3aed14' : 'var(--row)' }}>
            <dd className="text-[15px] font-bold tabular-nums" style={{ color: t.asks ? '#7c3aed' : 'var(--faint)' }}>{t.asks}</dd>
            <dt className="text-[10.5px] text-[var(--muted)]">Asks</dt>
          </div>
        </dl>
      </div>
    </Link>
    <Link href={`/sprints/notes?sprint=${t.s.id}`} className="flex items-center justify-between gap-2 border-t border-[var(--line-soft)] px-3.5 py-2 text-[12px] hover:bg-[var(--row)]">
      <span className="font-semibold" style={{ color: t.hue.deep }}>Where we stand ›</span>
      <span className="flex items-center gap-1.5 tabular-nums text-[var(--muted)]">
        <span className="h-1.5 w-12 overflow-hidden rounded-full bg-[var(--row)]"><span className="block h-full" style={{ width: `${t.pages ? (t.noted / t.pages) * 100 : 0}%`, background: t.hue.main }} /></span>
        {t.noted} of {t.pages} pages written
      </span>
    </Link>
    </div>
  )
}
