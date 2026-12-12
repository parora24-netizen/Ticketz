import { PageHeader } from '@/components/ui'
import { getMe } from '@/lib/auth'
import { loadPeople } from '@/lib/data'
import { createClient } from '@/lib/supabase/server'
import { ReplatformGrid, type RoadmapRow } from './replatform-grid'

const HORIZON_LABEL = { now: 'Now', next: 'Next', q1: 'Q1' } as const

const HORIZON_NOTE = { now: 'Basic clean-up: security, lost records, risky components', next: 'Performance, reliability and scale', q1: 'Self-service and multi-tenancy' } as const

/**
 * The re-platform plan: engineering work outside the release, in tracks by horizon. The test runs
 * do not find or close this work, so each task says when it is done.
 */
export default async function ReplatformPage() {
  await getMe()
  const supabase = await createClient()
  const [{ data }, people, { data: tix }] = await Promise.all([
    supabase.from('roadmap_tasks').select('*').order('sort'),
    loadPeople(),
    supabase.from('tickets').select('roadmap_task_id, state').not('roadmap_task_id', 'is', null),
  ])
  const ticketsOf = (id: string) => (tix ?? []).filter((t) => t.roadmap_task_id === id)
  const isOpen = (s: string) => !['closed', 'deferred', 'duplicate'].includes(s)
  const name = new Map(people.map((p) => [p.id, p.name]))
  const rows: RoadmapRow[] = (data ?? []).map((t) => ({
    id: t.id, num: t.num, horizon: t.horizon, track: t.track, title: t.title, detail: t.detail, done_check: t.done_check,
    owner_id: t.owner_id, owner: t.owner_id ? name.get(t.owner_id) ?? null : null, target_on: t.target_on, status: t.status, first: t.first, sort: t.sort,
    tickets_all: ticketsOf(t.id).length, tickets_open: ticketsOf(t.id).filter((x) => isOpen(x.state as string)).length,
  }))
  const first = rows.filter((r) => r.first && r.status !== 'done')
  return (
    <>
      <PageHeader sub="Engineering work outside the release, in tracks by horizon. The test runs do not close this work: each task says when it is done." />
      <ReplatformGrid above={<>
      {first.length > 0 && (
        <p className="mb-3 border-l-4 border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2 text-[13px]">
          <b>Do first:</b> {first.map((r) => `RP-${r.num} ${r.title}`).join(' · ')}
        </p>
      )}
      <div className="mb-4 grid grid-cols-1 gap-3 lg:grid-cols-3">
        {(['now', 'next', 'q1'] as const).map((h) => {
          const inH = rows.filter((r) => r.horizon === h)
          const tracks = [...new Set(inH.map((r) => r.track))]
          return (
            <section key={h} className="card p-4">
              <h2 className="text-[14px] font-semibold">{HORIZON_LABEL[h]} <span className="font-normal text-[var(--muted)]">· {HORIZON_NOTE[h]}</span></h2>
              <ul className="mt-2 space-y-1 text-[12.5px]">
                {tracks.map((t) => {
                  const ts = inH.filter((r) => r.track === t)
                  const done = ts.filter((r) => r.status === 'done').length
                  const blocked = ts.filter((r) => r.status === 'blocked').length
                  const owners = [...new Set(ts.map((r) => r.owner).filter(Boolean))]
                  return (
                    <li key={t} className="flex items-baseline justify-between gap-2">
                      <span className="min-w-0 truncate">{t}</span>
                      <span className="shrink-0 tabular-nums text-[var(--muted)]">
                        {done}/{ts.length} done{blocked ? <span className="text-[var(--warn)]"> · {blocked} blocked</span> : null}{owners.length ? ` · ${owners.join(', ')}` : <span className="text-[var(--faint)]"> · no owner</span>}
                      </span>
                    </li>
                  )
                })}
              </ul>
            </section>
          )
        })}
      </div>
      </>} rows={rows} people={people.filter((p) => p.active).map((p) => ({ id: p.id, name: p.name }))} />
    </>
  )
}
