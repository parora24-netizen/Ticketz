import Link from '@/components/link'
import { notFound } from 'next/navigation'
import { Flash } from '@/components/flash'
import { SubmitButton } from '@/components/submit-button'
import { Chip, PageHeader, StateChip } from '@/components/ui'
import { getMe } from '@/lib/auth'
import { fmtDate, loadPeople } from '@/lib/data'
import { createClient } from '@/lib/supabase/server'
import type { TicketState } from '@/lib/workflow/ticket-machine'
import { raiseRoadmapTicket } from '../actions'

const HORIZON = { now: 'Now', next: 'Next', q1: 'Q1' } as const
const STATUS: Record<string, string> = { not_started: 'Not started', in_progress: 'In progress', blocked: 'Blocked', done: 'Done' }

/** One re-platform task: why, when it is done, and the tickets doing the work (ENG-n). */
export default async function RoadmapTaskPage({ params, searchParams }: { params: Promise<{ num: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { num } = await params
  const sp = await searchParams
  await getMe()
  const n = Number(num.replace(/^RP-/i, ''))
  if (!Number.isInteger(n)) notFound()
  const supabase = await createClient()
  const { data: task } = await supabase.from('roadmap_tasks').select('*').eq('num', n).maybeSingle()
  if (!task) notFound()
  const [{ data: tickets }, people] = await Promise.all([
    supabase.from('ticket_list').select('key, title, state, severity, owner_name, tester_name, blocked_reason').eq('roadmap_task_id', task.id).order('logged_on', { ascending: false }).order('key'),
    loadPeople(),
  ])
  const owner = people.find((p) => p.id === task.owner_id)?.name ?? null
  const open = (tickets ?? []).filter((t) => !['closed', 'deferred', 'duplicate'].includes(t.state as string)).length
  return (
    <>
      <PageHeader title={task.title} sub={<><Link href="/replatform" className="text-[var(--accent)] hover:underline">Re-platform</Link> · <span className="mono">RP-{task.num}</span> · {HORIZON[task.horizon as keyof typeof HORIZON]} · {task.track}{owner ? ` · ${owner}` : ' · no owner'}{task.target_on ? ` · target ${fmtDate(task.target_on)}` : ''}</>}>
        {task.first && <Chip tone="warn">Do first</Chip>}
        <Chip tone={task.status === 'done' ? 'good' : task.status === 'blocked' ? 'warn' : task.status === 'in_progress' ? 'accent' : 'muted'}>{STATUS[task.status] ?? task.status}</Chip>
      </PageHeader>
      <Flash error={sp.error} ok={sp.ok} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-4">
          <section className="card space-y-3 p-5 text-[13px]">
            {task.detail && <div><h3 className="label">Why</h3><p className="mt-1 whitespace-pre-wrap text-[var(--ink-2)]">{task.detail}</p></div>}
            <div><h3 className="label">Done when</h3><p className="mt-1 whitespace-pre-wrap">{task.done_check ?? <span className="text-[var(--muted)]">Not written yet: set it on the Re-platform grid.</span>}</p></div>
          </section>
          <section className="card">
            <h3 className="border-b border-[var(--line)] px-4 py-2.5 text-[14px] font-semibold">Tickets <span className="font-normal text-[var(--muted)]">· {open} open of {(tickets ?? []).length}</span></h3>
            {(tickets ?? []).length ? (
              <ul className="divide-y divide-[var(--row)]">
                {(tickets ?? []).map((t) => (
                  <li key={t.key as string} className="flex items-center gap-3 px-4 py-2 text-[13px]">
                    <Link href={`/tickets/${encodeURIComponent(t.key as string)}`} className="mono shrink-0 font-medium text-[var(--accent)] hover:underline">{t.key as string}</Link>
                    <span className="min-w-0 flex-1 truncate" title={t.title as string}>{t.title as string}</span>
                    {t.blocked_reason && <span className="shrink-0 text-[11.5px] font-semibold text-[var(--crit)]">Blocked</span>}
                    <span className="shrink-0 text-[12px] text-[var(--muted)]">{(t.owner_name as string | null) ?? 'No owner'}</span>
                    <StateChip s={t.state as TicketState} />
                  </li>
                ))}
              </ul>
            ) : <p className="px-4 py-3 text-[12.5px] text-[var(--muted)]">No tickets yet. Raise one for each piece of work this task needs.</p>}
          </section>
        </div>
        <aside>
          <section className="card p-4">
            <h3 className="text-[14px] font-semibold">Raise a ticket</h3>
            <p className="mt-0.5 text-[12px] text-[var(--muted)]">An ENG ticket for this task. It stays out of the release&apos;s sprints and counts; {owner ?? 'the task\'s owner'} checks it when it is ready.</p>
            <form action={raiseRoadmapTicket} className="mt-3 space-y-2">
              <input type="hidden" name="task_id" value={task.id} />
              <input type="hidden" name="task_num" value={task.num} />
              <input name="title" required minLength={3} maxLength={300} placeholder="What needs doing" className="input w-full" />
              <textarea name="description" rows={4} maxLength={20000} placeholder="Details, approach, where in the code" className="input w-full" />
              <div className="flex gap-2">
                <select name="severity" defaultValue="High" className="select flex-1" aria-label="Severity">
                  {['Critical', 'High', 'Medium', 'Low'].map((p) => <option key={p}>{p}</option>)}
                </select>
                <select name="owner_id" defaultValue="" className="select flex-1" aria-label="Owner">
                  <option value="">No owner yet</option>
                  {people.filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
              <SubmitButton primary className="w-full" pendingText="Raising…">Raise ticket</SubmitButton>
            </form>
          </section>
        </aside>
      </div>
    </>
  )
}
