'use client'

import Link from '@/components/link'
import { useRouter } from 'next/navigation'
import { DataGrid, type Column } from '@/components/grid/data-grid'
import { Chip } from '@/components/ui'
import { updateRoadmapTasks } from './actions'

export type RoadmapRow = {
  id: string; num: number; horizon: 'now' | 'next' | 'q1'; track: string; title: string; detail: string | null
  done_check: string | null; owner: string | null; owner_id: string | null; target_on: string | null; status: string; first: boolean; sort: number
  tickets_open: number; tickets_all: number
}

export const HORIZON_LABEL = { now: 'Now', next: 'Next', q1: 'Q1' } as const
const STATUS = [
  { value: 'not_started', label: 'Not started' }, { value: 'in_progress', label: 'In progress' },
  { value: 'blocked', label: 'Blocked' }, { value: 'done', label: 'Done' },
]
const statusLabel = (s: string) => STATUS.find((x) => x.value === s)?.label ?? s
const TONE: Record<string, 'muted' | 'accent' | 'warn' | 'good'> = { not_started: 'muted', in_progress: 'accent', blocked: 'warn', done: 'good' }
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)

/** Every re-platform task: owner, target and status are edited in place. */
export function ReplatformGrid({ rows, people, above }: { rows: RoadmapRow[]; people: { id: string; name: string }[]; above?: React.ReactNode }) {
  const router = useRouter()
  const owners = [{ value: '__none', label: 'No owner' }, ...people.map((p) => ({ value: p.id, label: p.name }))]
  const cols: Column<RoadmapRow>[] = [
    { key: 'num', header: '#', width: 70, mono: true, value: (r) => `RP-${r.num}`, sortValue: (r) => (r.first ? -1 : 0) * 1e6 + ['now', 'next', 'q1'].indexOf(r.horizon) * 1e4 + r.sort,
      render: (r) => <Link href={`/replatform/${r.num}`} className="font-medium text-[var(--accent)] hover:underline">RP-{r.num}</Link> },
    { key: 'horizon', header: 'Horizon', width: 80, value: (r) => HORIZON_LABEL[r.horizon], sortValue: (r) => ['now', 'next', 'q1'].indexOf(r.horizon) },
    { key: 'track', header: 'Track', width: 190, value: (r) => r.track },
    { key: 'title', header: 'Task', width: 420, value: (r) => r.title,
      render: (r) => <Link href={`/replatform/${r.num}`} title={r.detail ?? undefined} className="hover:underline">{r.first && <Chip tone="warn">Do first</Chip>} {r.title}</Link> },
    { key: 'tickets', header: 'Tickets', width: 90, align: 'right', value: (r) => r.tickets_all ? `${r.tickets_open} open / ${r.tickets_all}` : '', sortValue: (r) => r.tickets_open,
      render: (r) => r.tickets_all ? <span className="tabular-nums">{r.tickets_open}<span className="text-[var(--muted)]"> / {r.tickets_all}</span></span> : <span className="text-[var(--faint)]">—</span> },
    { key: 'done_check', header: 'Done when', width: 320, value: (r) => r.done_check ?? '', edit: { field: 'done_check', kind: 'text' } },
    { key: 'owner', header: 'Owner', width: 130, value: (r) => r.owner ?? 'No owner', edit: { field: 'owner_id', kind: 'select', options: owners },
      render: (r) => r.owner ?? <span className="text-[var(--faint)]">No owner</span> },
    { key: 'target', header: 'Target', width: 110, mono: true, value: (r) => r.target_on ?? '', edit: { field: 'target_on', kind: 'date' },
      render: (r) => r.target_on ? <span className={r.status !== 'done' && r.target_on < today() ? 'font-semibold text-[var(--crit)]' : ''}>{r.target_on}</span> : <span className="text-[var(--faint)]">—</span> },
    { key: 'status', header: 'Status', width: 120, value: (r) => statusLabel(r.status), edit: { field: 'status', kind: 'select', options: STATUS },
      render: (r) => <Chip tone={TONE[r.status] ?? 'muted'}>{statusLabel(r.status)}</Chip> },
  ]
  return (
    <DataGrid rows={rows} columns={cols} csvName="re-platform" selectable searchPlaceholder="Search re-platform tasks"
      defaultSort={[{ key: 'num', dir: 1 }]} above={above}
      charts={[{ key: 'horizon', title: 'By horizon', order: ['Now', 'Next', 'Q1'] }, { key: 'status', title: 'By status', order: ['Not started', 'In progress', 'Blocked', 'Done'] }, { key: 'track', title: 'By track' }, { key: 'owner', title: 'By owner' }]}
      onSave={async (ids, patch) => {
        const p: Parameters<typeof updateRoadmapTasks>[1] = {}
        if ('owner_id' in patch) p.owner_id = patch.owner_id && patch.owner_id !== '__none' ? patch.owner_id : null
        if ('target_on' in patch) p.target_on = patch.target_on || null
        if ('status' in patch) p.status = patch.status as 'done'
        if ('done_check' in patch) p.done_check = patch.done_check || null
        const res = await updateRoadmapTasks(ids, p)
        if (res.error) return { error: res.error }
        router.refresh()
        return {}
      }} />
  )
}
