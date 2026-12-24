import Link from '@/components/link'
import { Tabs, openSprintTabs } from '@/components/tabs'
import { PageHeader } from '@/components/ui'
import { loadAreaResults } from '@/lib/area-results'
import { passingPct } from '@/lib/ticket-holds'
import { getMe } from '@/lib/auth'
import { fetchAll, isEarlierSprint, loadAreas, loadPeople, loadSprintAreas, loadSprints, timeAgo } from '@/lib/data'
import { createClient } from '@/lib/supabase/server'
import { TRACK_HUES, type Hue } from '../hues'
import { NoteCell } from './note-cell'

type Note = { zone: string; area_id: string | null; working: string | null; gaps: string | null; updated_by: string | null; updated_at: string }
const NEUTRAL: Hue = { main: '#64748b', soft: '#f1f5f9', deep: '#1e293b' }
const OPEN = ['new', 'triaged', 'in_fix', 'reopened']
const ticketsHref = (areaId: string, state: string) => `/tickets?view=grid&area=${areaId}&state=${state}`

/** A ticket count that opens those tickets; a zero is just a zero. */
function Count({ n, href, label, className }: { n: number; href: string; label: string; className: string }) {
  if (!n) return <span className="text-[var(--faint)]">0</span>
  return <Link href={href} title={`${label}. Click to see them.`} className={`${className} underline decoration-dotted underline-offset-2 hover:decoration-solid`}>{n}</Link>
}

/**
 * Where we stand: the numbers say how much is tested and fixed; this says how each zone and page
 * feels. One line on what works well and one on the gaps, written by the page's owner.
 */
export default async function WhereWeStandPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams
  const me = await getMe()
  const db = await createClient()
  type LightTicket = { area_id: string | null; zone: string | null; page: string | null; state: string; current_sprint_id: string | null }
  const [areas, people, sprints, sprintAreas, { data: noteRows }, results, tickets] = await Promise.all([
    loadAreas(), loadPeople(), loadSprints(), loadSprintAreas(),
    db.from('quality_notes').select('zone, area_id, working, gaps, updated_by, updated_at'),
    loadAreaResults(db),
    fetchAll<LightTicket>((from, to) => db.from('ticket_list').select('area_id, zone, page, state, current_sprint_id').is('roadmap_task_id', null).order('id').range(from, to)),
  ])
  const name = new Map(people.map((p) => [p.id, p.name]))
  const notes = (noteRows ?? []) as Note[]
  const noteFor = (zone: string, areaId: string | null) => notes.find((n) => n.zone === zone && n.area_id === areaId)

  // The fix sprints in tile order give each zone its tile's colour.
  const tracks = sprints.filter((s) => s.kind === 'fix' && !isEarlierSprint(s)).sort((a, b) => a.starts_on.localeCompare(b.starts_on))
  const sprintOfArea = new Map<string, (typeof tracks)[number]>()
  for (const s of tracks) for (const x of sprintAreas.filter((y) => y.sprint_id === s.id)) if (!sprintOfArea.has(x.area_id)) sprintOfArea.set(x.area_id, s)
  const hueOf = (sprintId?: string) => { const i = tracks.findIndex((t) => t.id === sprintId); return i < 0 ? NEUTRAL : TRACK_HUES[i % TRACK_HUES.length] }

  const sprint = sp.sprint ? tracks.find((t) => t.id === sp.sprint || t.name === sp.sprint) : undefined
  const who = sp.who === 'me' ? me.id : sp.who
  const live = areas.filter((a) => a.in_release !== false)
  const shown = live.filter((a) => (!sprint || sprintAreas.some((x) => x.sprint_id === sprint.id && x.area_id === a.id)) && (!who || a.owner_id === who))
  const zones = [...new Set(shown.map((a) => a.zone))]

  // Per page: each case's latest result that is not a skip (a skip means not tested this time, so it
  // never hides an earlier pass or failure), and tickets still open, waiting for retest or deferred.
  // Deferred cases are left out of Passing altogether. A ticket not closed yet holds its page back: a
  // passing case with one does not count as passing, and one with no case counts as one more check.
  const resultOf = new Map(results.map((x) => [x.area_id, x]))
  const openBy = new Map<string, number>()
  const retestBy = new Map<string, number>()
  const deferredBy = new Map<string, number>()
  for (const t of tickets) {
    const id = t.area_id ?? live.find((a) => a.zone === t.zone && a.page === t.page)?.id
    if (!id) continue
    if (OPEN.includes(t.state)) openBy.set(id, (openBy.get(id) ?? 0) + 1)
    if (t.state === 'ready_for_retest') retestBy.set(id, (retestBy.get(id) ?? 0) + 1)
    if (t.state === 'deferred') deferredBy.set(id, (deferredBy.get(id) ?? 0) + 1)
  }

  const written = (n?: Note) => !!(n && (n.working || n.gaps))
  const pagesNoted = shown.filter((a) => written(noteFor(a.zone, a.id))).length
  const zonesNoted = zones.filter((z) => written(noteFor(z, null))).length
  const owners = [...new Set(live.map((a) => a.owner_id).filter(Boolean))] as string[]
  const href = (p: Record<string, string | undefined>) => {
    const q = new URLSearchParams(Object.entries({ sprint: sprint?.id, who: sp.who, ...p }).filter(([, v]) => v) as [string, string][]).toString()
    return `/sprints/notes${q ? `?${q}` : ''}`
  }
  const chip = (on: boolean) => `rounded-full border px-2.5 py-0.5 text-[12px] ${on ? 'border-[var(--navy)] bg-[var(--navy)] text-white' : 'border-[var(--line)] bg-white text-[var(--ink-2)] hover:border-[var(--navy)]'}`

  return (
    <>
      <Tabs items={openSprintTabs(sprints)} active="notes" />
      <PageHeader sub="One line on what works well and one on the gaps, for each zone and each page. The numbers show how much is tested and fixed; these lines show how it really feels. Click a box to write; it saves when you leave it." />

      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="label mr-1">Sprint</span>
          <Link href={href({ sprint: undefined })} className={chip(!sprint)}>All</Link>
          {tracks.map((t) => <Link key={t.id} href={href({ sprint: t.id })} className={chip(sprint?.id === t.id)}>{t.name}</Link>)}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="label mr-1">Owner</span>
          <Link href={href({ who: undefined })} className={chip(!sp.who)}>Everyone</Link>
          <Link href={href({ who: 'me' })} className={chip(sp.who === 'me')}>Mine</Link>
          {owners.map((id) => <Link key={id} href={href({ who: id })} className={chip(sp.who === id)}>{name.get(id) ?? '?'}</Link>)}
        </div>
        <span className="ml-auto text-[12.5px] text-[var(--muted)]">
          <b className="tabular-nums text-[var(--navy-ink)]">{pagesNoted}</b> of <span className="tabular-nums">{shown.length}</span> pages and{' '}
          <b className="tabular-nums text-[var(--navy-ink)]">{zonesNoted}</b> of <span className="tabular-nums">{zones.length}</span> zones written
        </span>
      </div>

      {zones.length === 0 && <p className="card p-6 text-center text-[var(--muted)]">No pages here.</p>}
      <div className="space-y-4">
        {zones.map((zone) => {
          const pages = shown.filter((a) => a.zone === zone)
          const zs = sprintOfArea.get(pages[0].id)
          const hue = hueOf(zs?.id)
          const zn = noteFor(zone, null)
          const zoneOwners = [...new Set(pages.map((a) => a.owner_id && name.get(a.owner_id)).filter(Boolean))].join(', ')
          const noted = pages.filter((a) => written(noteFor(zone, a.id))).length
          return (
            <section key={zone} className="overflow-hidden rounded-[4px] border border-[var(--line)] bg-white shadow-sm" style={{ borderTop: `4px solid ${hue.main}` }}>
              <header className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 pt-3 pb-2" style={{ background: `linear-gradient(135deg, ${hue.soft}, #ffffff 70%)` }}>
                <h2 className="heading text-[17px]" style={{ color: hue.deep }}>{zone}</h2>
                {zs && <Link href={`/sprints/${zs.id}`} className="rounded-full px-2 py-0.5 text-[10.5px] font-semibold text-white" style={{ background: hue.main }}>{zs.name}</Link>}
                {zoneOwners && <span className="text-[12px] text-[var(--muted)]">Owner <b className="text-[var(--ink)]">{zoneOwners}</b></span>}
                <span className="ml-auto text-[12px] tabular-nums text-[var(--muted)]">{noted} of {pages.length} pages written</span>
              </header>
              <div className="grid grid-cols-1 gap-2 border-b border-[var(--line-soft)] px-4 pb-3 md:grid-cols-2">
                <div className="rounded-[3px] border-l-4 border-[#16a34a] bg-[#16a34a0d] py-1 pl-2">
                  <div className="text-[10.5px] font-semibold uppercase tracking-wide text-[#15803d]">Zone · working well</div>
                  <NoteCell zone={zone} areaId={null} field="working" value={zn?.working ?? null} placeholder="What works well across the zone…" />
                </div>
                <div className="rounded-[3px] border-l-4 border-[#dc2626] bg-[#dc26260d] py-1 pl-2">
                  <div className="text-[10.5px] font-semibold uppercase tracking-wide text-[#b91c1c]">Zone · gaps</div>
                  <NoteCell zone={zone} areaId={null} field="gaps" value={zn?.gaps ?? null} placeholder="What is missing or shaky…" />
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] table-fixed text-[12.5px]">
                  <thead>
                    <tr className="border-b border-[var(--line-soft)] text-left text-[11px] text-[var(--muted)]">
                      <th className="w-[15%] px-4 py-1.5 font-medium">Page</th>
                      <th className="w-[62px] px-2 py-1.5 font-medium">Owner</th>
                      <th className="w-[82px] px-2 py-1.5 text-right font-medium" title="Cases whose latest real result (not a skip) is a pass and that have no open or retest ticket, out of the page's cases plus its open or retest tickets that have no case. Bar: green passing, amber has a ticket, red failed, grey not run yet. Deferred cases are not counted. Hover a row for the counts.">Passing</th>
                      <th className="w-[58px] px-2 py-1.5 text-right font-medium" title="Open tickets / waiting for retest. Click a number to see them.">Open / retest</th>
                      <th className="w-[66px] px-2 py-1.5 text-right font-medium" title="Deferred tickets. Click a number to see them. Their cases are not counted in Passing unless they pass.">Deferred</th>
                      <th className="px-2 py-1.5 font-medium text-[#15803d]">Working well</th>
                      <th className="px-2 py-1.5 font-medium text-[#b91c1c]">Gaps</th>
                      <th className="w-[84px] px-3 py-1.5 font-medium">Updated</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pages.map((a) => {
                      const n = noteFor(zone, a.id)
                      const res = resultOf.get(a.id)
                      const total = res ? res.passed + res.failed + res.not_run + res.with_ticket : 0
                      const pct = res ? passingPct(res.passed, total) : null
                      const open = openBy.get(a.id) ?? 0
                      const retest = retestBy.get(a.id) ?? 0
                      const deferred = deferredBy.get(a.id) ?? 0
                      return (
                        <tr key={a.id} className={`border-b border-[var(--line-soft)] align-top last:border-0 ${a.owner_id === me.id && !written(n) ? 'bg-[#fffbeb]' : ''}`}>
                          <td className="px-4 py-1.5 font-medium">
                            <Link href={`/cases?area=${a.id}`} className="hover:underline">{a.page}</Link>
                          </td>
                          <td className="px-2 py-1.5 text-[var(--ink-2)]">{a.owner_id ? name.get(a.owner_id) : <span className="text-[var(--faint)]">—</span>}</td>
                          <td className="px-2 py-1.5 text-right tabular-nums">
                            {pct === null ? <span className="text-[var(--faint)]">—</span> : (
                              <span className="inline-flex items-center gap-1.5" title={`${res!.passed} passing · ${res!.with_ticket} held by an open or retest ticket · ${res!.failed} failed · ${res!.not_run} not run yet, of ${total}${res!.deferred ? ` · ${res!.deferred} deferred, not counted` : ''}`}>
                                <span className="flex h-1.5 w-7 overflow-hidden rounded-full bg-[var(--line-soft)]">
                                  <span style={{ width: `${(res!.passed / total) * 100}%`, background: '#16a34a' }} />
                                  <span style={{ width: `${(res!.with_ticket / total) * 100}%`, background: '#f59e0b' }} />
                                  <span style={{ width: `${(res!.failed / total) * 100}%`, background: '#dc2626' }} />
                                </span>
                                {pct}%
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-1.5 text-right tabular-nums">
                            <Count n={open} href={ticketsHref(a.id, OPEN.join(','))} label={`${a.page}: ${open} open`} className="font-semibold text-[#b45309]" />
                            <span className="text-[var(--faint)]"> / </span>
                            <Count n={retest} href={ticketsHref(a.id, 'ready_for_retest')} label={`${a.page}: ${retest} waiting for retest`} className="text-[#0d9488]" />
                          </td>
                          <td className="px-2 py-1.5 text-right tabular-nums">
                            <Count n={deferred} href={ticketsHref(a.id, 'deferred')} label={`${a.page}: ${deferred} deferred`} className="text-[var(--ink-2)]" />
                          </td>
                          <td className="px-1 py-0.5"><NoteCell zone={zone} areaId={a.id} field="working" value={n?.working ?? null} placeholder="What works well…" /></td>
                          <td className="px-1 py-0.5"><NoteCell zone={zone} areaId={a.id} field="gaps" value={n?.gaps ?? null} placeholder="Gaps still…" /></td>
                          <td className="px-3 py-1.5 text-[11px] text-[var(--muted)]">{n && written(n) ? <>{timeAgo(n.updated_at)}{n.updated_by ? <><br />{name.get(n.updated_by)}</> : null}</> : <span className="text-[var(--faint)]">Not yet</span>}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )
        })}
      </div>
    </>
  )
}
