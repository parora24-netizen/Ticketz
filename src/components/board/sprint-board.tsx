'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useState } from 'react'
import { Dialog } from '@/components/dialog'
import { toast } from '@/components/toast'
import { PriorityChip } from '@/components/ui'
import Link from '@/components/link'
import { STAGES, STAGE_LABEL, TEST_STAGES, TEST_STAGE_LABEL, type Stage, type TestStage } from '@/lib/workflow/case-stage'
import { FIX_STAGES, FIX_STAGE_LABEL, boardMove, droppableFixStages, droppableStages, droppableTestStages, fixBoardMove, testBoardMove, type FixStage } from '@/lib/workflow/board-moves'
import { STATE_LABEL, type Role, type TicketState } from '@/lib/workflow/ticket-machine'
import { moveTicketFromBoard, recordCaseResult, setTicketBlocked, updateCases } from '@/app/(app)/actions'
import type { StandupCard } from '@/lib/standup'
import { StandupPersonCard } from '@/app/(app)/standup/standup-deck'
import { CaseDrawer } from './case-drawer'
import { ClosureSummary } from './closure-summary'
import { FocusStar } from '@/components/focus'
import { PersonFilter } from './person-filter'
import { useRemembered } from '@/components/remember'
import { SearchInput } from '@/components/search-input'

export type SprintCard = {
  id: string
  /** The test case's ID; empty for a ticket with no case. */
  tc_id: string
  /** The test case behind the card; null for a ticket with no case. */
  case_id: string | null
  title: string
  priority: 'Critical' | 'High' | 'Medium' | 'Low'
  zone: string
  page: string
  stage: Col
  test_by: 'auto' | 'manual'
  tester_id: string | null
  tester_name: string | null
  auto_result: string | null
  manual_result: string | null
  /** Open asks this case's skipped automated run waits on. */
  waiting?: { key: string; title: string; owner: string | null }[]
  needs_ticket: boolean
  /** A fix sprint's ticket with no test case: the card opens the ticket's page. */
  caseless?: boolean
  ticket: { id: string; key: string; state: TicketState; owner_id: string | null; owner_name: string | null; kind?: 'defect' | 'test_mismatch' | 'task'; blocked_reason?: string | null; blocked_ask?: string | null; focus?: boolean } | null
}

const RESULT: Record<string, [string, string]> = {
  passed: ['Passed', 'text-[var(--good)]'], failed: ['Failed', 'text-[var(--crit)]'], blocked: ['Blocked', 'text-[var(--warn)]'],
  known_defect: ['Known defect', 'text-[var(--warn)]'], skipped: ['Skipped', 'text-[var(--muted)]'],
}
const Res = ({ r }: { r: string | null }) =>
  r ? <span className={`font-semibold ${RESULT[r]?.[1] ?? ''}`}>{RESULT[r]?.[0] ?? r}</span> : <span>—</span>
/** The automated result on a card: a skip held up by an open ask names the ask instead. */
const AutoRes = ({ c }: { c: SprintCard }) => c.waiting?.length
  ? <span className="font-semibold text-[var(--warn)]" title={c.waiting.map((a) => `${a.key}, waiting on ${a.owner ?? 'nobody yet'}: ${a.title}`).join('\n')}>Waiting · {c.waiting.map((a) => a.key).join(', ')}</span>
  : <Res r={c.auto_result} />
const PRIORITY = ['Critical', 'High', 'Medium', 'Low']

/** A column on either board: the case board (To test, Fix, Retest, Done) or a test sprint's. */
type Col = Stage | TestStage | FixStage
const isDone = (s: Col) => s === 'done' || s === 'passed'
// The case passes again: its manual test passed and the automated run, if any, is not failing.
const passesNow = (c: SprintCard) => c.manual_result === 'passed' && c.auto_result !== 'failed' && c.auto_result !== 'known_defect'

/** Whose move a card is: the dev on the ticket while it is in Fix, otherwise the case's tester. */
function ownerOf(c: SprintCard, stage: Col): { id: string | null; name: string | null; role: string } {
  if (stage === 'fix' || stage === 'failed' || stage === 'triage' || stage === 'blocked') return { id: c.ticket?.owner_id ?? null, name: c.ticket?.owner_name ?? null, role: stage === 'triage' ? 'Owner' : 'Fix' }
  return { id: c.tester_id, name: c.tester_name, role: stage === 'retest' ? 'Retest' : 'Test' }
}

/**
 * The sprint as four steps. Drag a card to the next step and the board does that step (record a
 * pass, raise the failure, mark a fix ready, close on retest); click a card to work on it in place.
 * Filter by person to run the standup from here: ‹ › walks the team.
 */
export function SprintBoard({ cards, role, meId, people, sprints, active, areas = [], standup = [], today, sprintId, mode = 'cases', emptyAreas = [], sprintName = '', endsOn, sprintAsks = [] }: {
  cards: SprintCard[]
  sprintName?: string
  /** Open and answered asks on the sprint's pages, for what is left to close it. */
  sprintAsks?: { key: string; title: string; state: 'open' | 'answered'; holder: string | null }[]
  /** The sprint's last day, for what is left to close it. */
  endsOn?: string
  /** 'test' for a test sprint (No cases … Failed); 'fix' for a fix sprint (Not started, In progress, Retest, Done). */
  mode?: 'cases' | 'test' | 'fix'
  /** Test sprints: areas with no cases yet, shown in To write. */
  emptyAreas?: { id: string; label: string }[]
  sprintId: string
  today: string
  /** One card per active person, in the order standup goes round the room. */
  standup?: StandupCard[]
  areas?: string[]
  role: Role
  meId: string
  people: { id: string; name: string }[]
  sprints: { id: string; name: string }[]
  active: boolean
}) {
  const router = useRouter()
  const [local, setLocal] = useState<Record<string, Col>>({})
  const [dragging, setDragging] = useState<SprintCard | null>(null)
  const [ask, setAsk] = useState<{ card: SprintCard; to: Col; kind: 'fail' | 'build' | 'note' | 'block' } | null>(null)
  const [text, setText] = useState('')
  const [build, setBuild] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  // Filters are remembered per sprint for this person until they clear them; the search box starts empty.
  const [q, setQ] = useState('')
  const [onlyHigh, setOnlyHigh] = useRemembered(`sprint-board:${sprintId}:high`, false)
  const [onlyFocus, setOnlyFocus] = useRemembered(`sprint-board:${sprintId}:focus`, false)
  const [area, setArea] = useRemembered(`sprint-board:${sprintId}:area`, '')
  const [owner, setOwner] = useRemembered(`sprint-board:${sprintId}:owner`, '') // '' everyone, else person ids (or '__none' for nobody), comma-joined
  const owners = owner ? owner.split(',') : []
  const [byArea, setByArea] = useRemembered(`sprint-board:${sprintId}:by-area`, false)
  const [turn, setTurn] = useState<number | null>(null) // standup: whose turn, or null when not running
  // Lanes the user folded, and finished lanes they opened (finished lanes start folded).
  const [folded, setFolded] = useState<Set<string>>(new Set())
  const [unfolded, setUnfolded] = useState<Set<string>>(new Set())

  useEffect(() => setLocal({}), [cards])
  const stageOf = (c: SprintCard) => local[c.id] ?? c.stage
  // Fix boards are tickets, named by their key; other boards are cases.
  const nameOf = (c: SprintCard) => (mode === 'fix' && c.ticket ? c.ticket.key : c.tc_id)
  const cols: readonly Col[] = mode === 'test' ? TEST_STAGES : mode === 'fix' ? FIX_STAGES : STAGES
  const LABEL: Record<string, string> = mode === 'test' ? TEST_STAGE_LABEL : mode === 'fix' ? FIX_STAGE_LABEL : STAGE_LABEL
  const moveOf = (c: SprintCard, to: Col) => mode === 'test'
    ? testBoardMove(stageOf(c) as TestStage, to as TestStage, role)
    : mode === 'fix'
    ? (c.ticket ? fixBoardMove(stageOf(c) as FixStage, to as FixStage, role, c.ticket.state) : { error: 'No ticket on this card' })
    : boardMove(stageOf(c) as Stage, to as Stage, role, c.ticket?.state ?? null)
  const areaOf = (c: SprintCard) => `${c.zone} · ${c.page}`
  const matchesOwner = (c: SprintCard) => {
    if (!owners.length) return true
    const o = ownerOf(c, stageOf(c))
    return owners.some((id) => (id === '__none' ? !o.id && !isDone(stageOf(c)) : o.id === id))
    // Only cards that are these people's move now (the dev while it is being fixed, the tester to
    // test or retest), so the board matches the count beside their names.
  }
  const shown = cards.filter((c) => (!onlyHigh || c.priority === 'Critical' || c.priority === 'High') && (!onlyFocus || !!c.ticket?.focus) && (!area || areaOf(c) === area)
    && matchesOwner(c) && (!q || `${c.tc_id} ${c.title} ${c.ticket?.key ?? ''}`.toLowerCase().includes(q.toLowerCase())))
  // Fix sprints: a ticket whose case passes again can be closed in one click (lead and QA).
  const closable = (c: SprintCard) => mode === 'fix' && !!c.ticket && passesNow(c) && !isDone(stageOf(c)) && !('error' in moveOf(c, 'done'))
  const passing = shown.filter(closable)
  // Focus: the tickets a lead marked as what the team works on first.
  const focusCards = cards.filter((c) => c.ticket?.focus)
  const focusOpen = focusCards.filter((c) => !isDone(stageOf(c)))
  // Skipped cases held up by an open ask, counted by ask so "8 on Inder" reads apart from "8 skipped".
  const waitingCards = shown.filter((c) => c.waiting?.length && !isDone(stageOf(c)))
  const waitingAsksList = [...waitingCards.flatMap((c) => c.waiting ?? []).reduce((m, a) => m.set(a.key, { ...a, n: (m.get(a.key)?.n ?? 0) + 1 }), new Map<string, { key: string; title: string; owner: string | null; n: number }>()).values()]
  // One entry per person, with the cases waiting on them across all their asks.
  const waitingByOwner = [...waitingAsksList.reduce((m, a) => {
    const k = a.owner ?? ''
    const o = m.get(k) ?? { owner: a.owner, cases: new Set<string>(), asks: [] as typeof waitingAsksList }
    o.asks.push(a)
    for (const c of waitingCards) if (c.waiting?.some((w) => w.key === a.key)) o.cases.add(c.id)
    return m.set(k, o)
  }, new Map<string, { owner: string | null; cases: Set<string>; asks: typeof waitingAsksList }>()).values()].sort((a, b) => b.cases.size - a.cases.size)
  const [closing, setClosing] = useState(false)
  async function closePassing() {
    const list = passing
    if (!window.confirm(`Close ${list.length} tickets whose case passes now? Each is recorded as "Closed: the case already passes".`)) return
    setClosing(true)
    setLocal((l) => ({ ...l, ...Object.fromEntries(list.map((c) => [c.id, 'done' as Col])) }))
    const failed: string[] = []
    for (const c of list) {
      const res = await moveTicketFromBoard({ ticket_id: c.ticket!.id, to: 'closed' } as Parameters<typeof moveTicketFromBoard>[0])
      if (res.error) { failed.push(nameOf(c)); setLocal((l) => { const n = { ...l }; delete n[c.id]; return n }) }
    }
    setClosing(false)
    if (failed.length) toast(`${list.length - failed.length} closed; ${failed.length} could not be: ${failed.join(', ')}`, 'error')
    else toast(`${list.length} tickets closed`)
    router.refresh()
  }
  const targets: Col[] = !dragging ? [] : mode === 'test'
    ? droppableTestStages(stageOf(dragging) as TestStage, role)
    : mode === 'fix'
    ? (dragging.ticket ? droppableFixStages(stageOf(dragging) as FixStage, role, dragging.ticket.state) : [])
    : droppableStages(stageOf(dragging) as Stage, role, dragging.ticket?.state ?? null)
  const lanes = [...new Set([...shown.map(areaOf), ...(mode === 'test' && !q && !onlyHigh && !owner ? emptyAreas.filter((a) => !area || a.label === area).map((a) => a.label) : [])])].sort()
  const sortByPriority = (list: SprintCard[]) => list.sort((a, b) => PRIORITY.indexOf(a.priority) - PRIORITY.indexOf(b.priority))
  // The open card's place among the cards on show, in board order, to step through with Next.
  // Only open cards, as the count beside a name.
  const inStage = (list: SprintCard[]) => cols.flatMap((s) => sortByPriority(list.filter((c) => stageOf(c) === s)))
  const seq = (byArea ? lanes.flatMap((l) => inStage(shown.filter((c) => areaOf(c) === l))) : inStage(shown)).filter((c) => !isDone(stageOf(c)))
  const at = open ? seq.findIndex((c) => c.id === open) : -1
  const nav = at < 0 || seq.length < 2 ? undefined : {
    at, total: seq.length,
    prev: () => setOpen(seq[(at - 1 + seq.length) % seq.length].id),
    next: () => setOpen(seq[(at + 1) % seq.length].id),
  }

  // Open work per person, for the owner filter and the standup walk.
  const load = useMemo(() => {
    const m = new Map<string, number>()
    for (const c of cards) {
      const s = local[c.id] ?? c.stage
      if (isDone(s)) continue
      const id = ownerOf(c, s).id ?? '__none'
      m.set(id, (m.get(id) ?? 0) + 1)
    }
    return m
  }, [cards, local])
  // Round the room: the standup order when there is one, otherwise everyone on the team.
  const order = standup.length ? standup.map((s) => s.person.id) : people.map((p) => p.id)
  function step(d: 1 | -1) {
    if (!order.length) return
    const i = order.indexOf(owner)
    const n = i < 0 ? (d === 1 ? 0 : order.length - 1) : (i + d + order.length) % order.length
    setOwner(order[n])
    if (turn !== null) setTurn(n)
  }
  function startStandup() {
    if (!order.length) return
    setTurn(0)
    setOwner(order[0])
    setByArea(false)
  }
  function endStandup() {
    setTurn(null)
    setOwner('')
  }
  // ← → walk the room while standup runs (not while typing).
  useEffect(() => {
    if (turn === null) return
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (open || ask || t.closest('input, textarea, select, dialog')) return
      if (e.key === 'ArrowRight') { e.preventDefault(); step(1) }
      if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1) }
      if (e.key === 'Escape') endStandup()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  const speaker = turn !== null ? standup.find((s) => s.person.id === owner) ?? null : null

  function toggleLane(lane: string, isFolded: boolean) {
    const flip = (s: Set<string>, on: boolean) => { const n = new Set(s); if (on) n.add(lane); else n.delete(lane); return n }
    setFolded((s) => flip(s, !isFolded))
    setUnfolded((s) => flip(s, isFolded))
  }

  async function perform(card: SprintCard, to: Col, extra: { note?: string; build?: string } = {}) {
    const from = stageOf(card)
    const move = moveOf(card, to)
    if ('error' in move) return toast(move.error, 'error')
    setLocal((l) => ({ ...l, [card.id]: to }))
    const res: { error?: string; ticketKey?: string } = move.kind === 'result'
      ? await recordCaseResult({ case_id: card.id, result: move.result, note: extra.note, build: extra.build, raise_ticket: move.result === 'failed' })
      : move.kind === 'automation'
      ? await updateCases([card.id], { automation: move.value })
      : move.kind === 'block'
      ? await setTicketBlocked(card.ticket!.id, move.on ? (extra.note ?? '') : null)
      : await moveTicketFromBoard({ ticket_id: card.ticket!.id, to: move.to, fixed_in_build: extra.build, note: extra.note } as Parameters<typeof moveTicketFromBoard>[0])
    if (res.error) {
      setLocal((l) => ({ ...l, [card.id]: from }))
      toast(`${nameOf(card)}: ${res.error}`, 'error')
    } else {
      toast(`${nameOf(card)}: ${move.label}${res.ticketKey ? ` · ticket ${res.ticketKey}` : ''}`)
      router.refresh()
    }
  }

  function drop(to: Col) {
    const card = dragging
    setDragging(null)
    if (!card || stageOf(card) === to) return
    const move = moveOf(card, to)
    if ('error' in move) return toast(move.error, 'error')
    if (move.kind === 'result' && !active) return toast('Start the sprint before recording results, so they count toward it.', 'error')
    if (move.kind === 'result' && move.ask) { setText(''); setBuild(''); setAsk({ card, to, kind: 'fail' }); return }
    if (move.kind === 'ticket' && move.ask) { setText(''); setBuild(''); setAsk({ card, to, kind: move.ask }); return }
    if (move.kind === 'block' && move.ask) { setText(''); setAsk({ card, to, kind: 'block' }); return }
    void perform(card, to)
  }

  const card = (c: SprintCard) => {
    const s = stageOf(c)
    const o = ownerOf(c, s)
    return (
      <article key={c.id} draggable
        onDragStart={(e) => { setDragging(c); e.dataTransfer.effectAllowed = 'move' }}
        onDragEnd={() => setDragging(null)}
        onClick={() => setOpen(c.id)}
        onKeyDown={(e) => { if (e.key === 'Enter') setOpen(c.id) }}
        tabIndex={0}
        className={`cursor-pointer border bg-white p-2 outline-none hover:border-[var(--navy)] focus-visible:border-[var(--navy)] ${open === c.id ? 'border-[var(--navy)]' : 'border-[var(--line)]'} ${
          c.priority === 'Critical' ? 'shadow-[inset_3px_0_0_var(--crit)]' : c.priority === 'High' ? 'shadow-[inset_3px_0_0_var(--warn)]' : ''}`}>
        <div className="flex items-center justify-between gap-2">
          <span className="mono truncate text-[11.5px] font-medium text-[var(--accent)]">{c.ticket?.focus && <FocusStar className="mr-1" />}{nameOf(c)}</span>
          <span className="flex shrink-0 items-center gap-1">
            {s === 'test' && <span className="chip px-1.5 text-[10.5px]">{c.test_by === 'auto' ? 'Auto' : 'Manual'}</span>}
            <PriorityChip p={c.priority} />
          </span>
        </div>
        {!byArea && <div className="mt-1 truncate text-[11px] text-[var(--muted)]">{c.zone} · <b className="font-semibold text-[var(--ink-2)]">{c.page}</b></div>}
        <p className="mt-0.5 line-clamp-2 text-[12.5px] leading-snug">{c.title}</p>
        {mode === 'fix'
          ? <div className="mt-1 flex flex-wrap items-center gap-x-3 text-[11px] text-[var(--faint)]">
              {c.case_id ? <><span className="mono text-[var(--ink-2)]">{c.tc_id}</span><span>Auto <AutoRes c={c} /></span><span>Manual <Res r={c.manual_result} /></span></> : <span>No test case</span>}
            </div>
          : <div className="mt-1 flex items-center gap-3 text-[11px] text-[var(--faint)]">
          <span>Auto <AutoRes c={c} /></span>
          <span>Manual <Res r={c.manual_result} /></span>
        </div>}
        {c.ticket && mode !== 'fix' && (
          <div className="mt-1 truncate text-[11px]">
            <span className="mono text-[var(--accent)]">{c.ticket.key}</span>
            <span className="text-[var(--muted)]"> · {STATE_LABEL[c.ticket.state]}</span>
          </div>
        )}
        {c.needs_ticket && !c.ticket && <div className="mt-1 text-[11px] font-semibold text-[var(--crit)]">Needs a ticket</div>}
        {c.ticket?.blocked_reason && <div className="mt-1 line-clamp-2 text-[11px] font-semibold text-[var(--crit)]" title={c.ticket.blocked_reason}>Blocked{c.ticket.blocked_ask ? ` · waiting on ${c.ticket.blocked_ask}` : ''}: <span className="font-normal">{c.ticket.blocked_reason}</span></div>}
        {mode === 'fix' && (s === 'triage' || s === 'fix') && (c.ticket?.kind === 'test_mismatch' || c.manual_result === 'passed') && (
          <div className="mt-1 flex flex-wrap gap-1">
            {c.ticket?.kind === 'test_mismatch' && <span className="chip px-1.5 text-[10.5px]">Test issue</span>}
            {c.manual_result === 'passed' && !passesNow(c) && <span className="chip border-[var(--warn-line)] bg-[var(--warn-soft)] px-1.5 text-[10.5px] text-[var(--warn)]">Manual passes, auto fails</span>}
            {passesNow(c) && (closable(c)
              ? <button type="button" onClick={(e) => { e.stopPropagation(); void perform(c, 'done') }} onKeyDown={(e) => e.stopPropagation()}
                  className="chip border-[var(--good-line)] bg-[var(--good-soft)] px-1.5 text-[10.5px] text-[var(--good)] hover:border-[var(--good)]">Passes now · Close ticket</button>
              : <span className="chip border-[var(--good-line)] bg-[var(--good-soft)] px-1.5 text-[10.5px] text-[var(--good)]">Passes now</span>)}
          </div>
        )}
        {!isDone(s) && (
          <div className="mt-1.5 flex items-center gap-1.5 border-t border-[var(--line-soft)] pt-1.5 text-[11px]">
            <span className="text-[var(--faint)]">{o.role}</span>
            {o.name
              ? <b className={`font-semibold ${o.id === meId ? 'text-[var(--accent)]' : 'text-[var(--ink-2)]'}`}>{o.id === meId ? 'You' : o.name}</b>
              : <span className="font-semibold text-[var(--warn)]">No owner</span>}
          </div>
        )}
      </article>
    )
  }

  // Step headings: stick under the title bar while the page scrolls, so the columns keep their names.
  const gridCols = { gridTemplateColumns: `repeat(${cols.length}, minmax(0, 1fr))` }
  const headings = (counts: (s: Col) => number) => (
    <div className="sticky top-0 z-10 grid gap-2 bg-[var(--bg)] pt-1 pb-2" style={gridCols}>
      {cols.map((stage, n) => (
        <div key={stage} className={`border-t-2 bg-white px-2.5 py-2 shadow-[0_1px_0_var(--line)] ${counts(stage) && !isDone(stage) ? (stage === 'failed' ? 'border-[var(--crit)]' : 'border-[var(--navy)]') : 'border-[var(--line)]'}`}>
          <div className="flex items-baseline justify-between">
            <h3 className="text-[12.5px] font-semibold text-[var(--navy-ink)]"><span className="mono mr-1.5 text-[11px] text-[var(--faint)]">{n + 1}</span>{LABEL[stage]}</h3>
            <span className="mono text-[11.5px] text-[var(--muted)]">{counts(stage)}</span>
          </div>
        </div>
      ))}
    </div>
  )
  // An area with no cases yet: the work is to write them.
  const areaCard = (a: { id: string; label: string }) => (
    <article key={a.id} className="border border-dashed border-[var(--line)] bg-white p-2">
      <div className="text-[12.5px] font-semibold text-[var(--navy-ink)]">{a.label}</div>
      <div className="mt-0.5 text-[11px] text-[var(--muted)]">No cases yet</div>
      <div className="mt-1.5 flex gap-3 border-t border-[var(--line-soft)] pt-1.5 text-[11.5px]">
        <Link href={`/cases/new?area=${a.id}`} className="font-semibold text-[var(--accent)] hover:underline">+ Write a case</Link>
        <Link href="/cases/import" className="text-[var(--accent)] hover:underline">Import</Link>
      </div>
    </article>
  )
  const cell = (stage: Col, list: SprintCard[], lane?: string) => {
    const can = targets.includes(stage) && (!lane || (dragging !== null && areaOf(dragging) === lane))
    const writes = stage === 'write' ? emptyAreas.filter((a) => (lane ? a.label === lane : (!area || a.label === area))) : []
    return (
      <div key={stage}
        onDragOver={(e) => { if (can) e.preventDefault() }}
        onDrop={(e) => { e.preventDefault(); drop(stage) }}
        className={`min-w-0 space-y-1.5 border p-1.5 transition-colors ${lane ? '' : 'min-h-40'} ${
          can ? 'border-dashed border-[var(--navy)] bg-[var(--accent-soft)]' : `border-transparent bg-[var(--surface-2)] ${dragging && !lane ? 'opacity-60' : ''}`}`}>
        {writes.map(areaCard)}
        {list.map(card)}
        {list.length === 0 && !writes.length && (can || !lane) && <p className="py-3 text-center text-[11.5px] text-[var(--faint)]">{can ? 'Drop here' : 'Empty'}</p>}
      </div>
    )
  }

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <div className="flex items-center">
          <button type="button" onClick={() => step(-1)} aria-label="Previous person" className="btn px-2">‹</button>
          <PersonFilter people={people} meId={meId} value={owners} load={load} everyone={cards.filter((c) => !isDone(stageOf(c))).length}
            onChange={(ids) => { setOwner(ids.join(',')); if (turn !== null) { const n = ids.length === 1 ? order.indexOf(ids[0]) : -1; if (n < 0) setTurn(null); else setTurn(n) } }} />
          <button type="button" onClick={() => step(1)} aria-label="Next person" className="btn -ml-px px-2">›</button>
        </div>
        {turn === null
          ? <button type="button" onClick={startStandup} className="btn btn-primary">Run standup</button>
          : <button type="button" onClick={endStandup} className="btn">End standup</button>}
        {cards.length > 0 && <>
        <SearchInput value={q} onChange={setQ} placeholder="Search cases or tickets" label="Search the board" />
        <button type="button" onClick={() => setOnlyHigh((v) => !v)} className={`btn ${onlyHigh ? 'btn-primary' : ''}`}>Critical &amp; High</button>
        {focusCards.length > 0 && <button type="button" onClick={() => setOnlyFocus((v) => !v)} aria-pressed={onlyFocus} className={`btn ${onlyFocus ? 'btn-primary' : ''}`}>★ Focus · {focusOpen.length}</button>}
        </>}
        {areas.length > 1 && (
          <>
            <select value={area} onChange={(e) => setArea(e.target.value)} className="select" aria-label="Area">
              <option value="">All {areas.length} areas</option>
              {areas.map((a) => <option key={a} value={a}>{a} · {cards.filter((c) => areaOf(c) === a).length}</option>)}
            </select>
            <button type="button" onClick={() => setByArea((v) => !v)} className={`btn ${byArea ? 'btn-primary' : ''}`}>Group by area</button>
            {byArea && (
              <>
                <button type="button" className="text-[12px] text-[var(--accent)] hover:underline" onClick={() => { setFolded(new Set()); setUnfolded(new Set(lanes)) }}>Open all</button>
                <button type="button" className="text-[12px] text-[var(--accent)] hover:underline" onClick={() => { setFolded(new Set(lanes)); setUnfolded(new Set()) }}>Fold all</button>
              </>
            )}
          </>
        )}
      </div>
      {turn !== null && (
        <div className="mb-3">
          <div className="mb-2 flex flex-wrap items-center gap-3 border border-[var(--navy)] bg-[var(--accent-soft)] px-3 py-2 text-[12.5px]">
            <b className="text-[var(--navy-ink)]">Standup · {turn + 1} of {order.length}</b>
            <span className="text-[var(--muted)]">Ask for status, then → for the next person. Esc ends it.</span>
            <span className="ml-auto flex gap-1">
              <button type="button" onClick={() => step(-1)} className="btn btn-sm">‹ Previous</button>
              <button type="button" onClick={() => step(1)} className="btn btn-sm btn-primary">{turn + 1 < order.length ? 'Next person ›' : 'Back to first ›'}</button>
            </span>
          </div>
          {speaker && <StandupPersonCard card={speaker} big />}
        </div>
      )}

      {(cards.length > 0 || emptyAreas.length > 0) && <>

      {mode === 'fix' && endsOn && turn === null && (
        <ClosureSummary sprintName={sprintName} today={today} endsOn={endsOn} closing={closing} asks={sprintAsks}
          onClose={passing.length && cards.filter(closable).length === passing.length ? () => void closePassing() : undefined}
          onPerson={(id) => { setOwner(id ?? '__none'); setOnlyHigh(false); setArea(''); setQ('') }}
          onHigh={() => { setOnlyHigh(true); setOwner(''); setArea('') }}
          cards={cards.map((c) => { const s = stageOf(c); const o = ownerOf(c, s); return { id: c.id, stage: s, priority: c.priority, owner: { id: o.id, name: o.name }, waiting: (c.waiting ?? []).map((w) => ({ key: w.key, owner: w.owner })), closable: closable(c) } })} />
      )}

      {focusOpen.length > 0 && (
        <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 border border-[var(--warn-line)] bg-[var(--warn-soft)] px-3 py-2 text-[12.5px]">
          <span><FocusStar /> <b className="font-semibold">Focus:</b> {Object.entries(focusOpen.reduce<Record<string, number>>((m, c) => { const l = LABEL[stageOf(c)] ?? stageOf(c); return { ...m, [l]: (m[l] ?? 0) + 1 } }, {})).map(([l, n]) => `${n} ${l.toLowerCase()}`).join(' · ')}</span>
          <button type="button" onClick={() => setOnlyFocus((v) => !v)} className="text-[var(--accent)] hover:underline">{onlyFocus ? 'Show every card' : 'Show only these'}</button>
        </div>
      )}
      {waitingCards.length > 0 && (
        <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 border border-[var(--warn-line)] bg-[var(--warn-soft)] px-3 py-2 text-[12.5px]">
          <span><b className="font-semibold">{waitingCards.length}</b> {waitingCards.length === 1 ? 'case is' : 'cases are'} waiting on an ask, not skipped:</span>
          {waitingByOwner.map((o) => (
            <span key={o.owner ?? ''}>
              {o.cases.size} on {o.owner ?? 'nobody yet'} (
              {o.asks.map((a, i) => (
                <span key={a.key}>{i > 0 && ', '}<a href={`/asks/${a.key}`} title={`${a.title} · ${a.n} case${a.n === 1 ? '' : 's'}`} className="text-[var(--accent)] hover:underline">{a.key}</a></span>
              ))})
            </span>
          ))}
        </div>
      )}
      {passing.length > 0 && (
        <div className="mb-2 flex flex-wrap items-center gap-3 border border-[var(--good-line)] bg-[var(--good-soft)] px-3 py-2 text-[12.5px]">
          <span><b className="font-semibold">{passing.length}</b> {passing.length === 1 ? 'ticket’s case passes' : 'tickets’ cases pass'} now, so {passing.length === 1 ? 'it' : 'they'} can be closed without a fix.</span>
          <button type="button" disabled={closing} onClick={() => void closePassing()} className="btn btn-sm ml-auto">{closing ? 'Closing…' : `Close ${passing.length}`}</button>
        </div>
      )}
      {/* One page scroll: no column scrolls, the headings stick. Narrow screens scroll sideways instead. */}
      <div className="max-lg:overflow-x-auto">
        <div className="max-lg:min-w-[760px]">
          {headings((s) => (s === 'write' ? emptyAreas.length : shown.filter((c) => stageOf(c) === s).length))}
          {byArea ? (
            <div className="space-y-2">
              {lanes.map((lane) => {
                const inLane = shown.filter((c) => areaOf(c) === lane)
                const left = inLane.filter((c) => !isDone(stageOf(c))).length + (emptyAreas.some((a) => a.label === lane) ? 1 : 0)
                const isFolded = folded.has(lane) || (left === 0 && !unfolded.has(lane))
                return (
                  <section key={lane} className="border border-[var(--line)] bg-white">
                    <button type="button" onClick={() => toggleLane(lane, isFolded)} aria-expanded={!isFolded}
                      className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left hover:bg-[var(--accent-soft)]">
                      <span className="w-3 text-[10px] text-[var(--muted)]">{isFolded ? '▸' : '▾'}</span>
                      <span className="text-[12.5px] font-semibold text-[var(--navy-ink)]">{lane}</span>
                      <span className="text-[11.5px] text-[var(--muted)]">{inLane.length ? `${inLane.length} cases · ${left ? `${left} left` : 'all done'}` : 'no cases yet'}</span>
                      <span className="ml-auto flex h-1.5 w-32 bg-[var(--surface-2)]">
                        <span className="h-1.5 bg-[var(--navy)]" style={{ width: `${inLane.length ? ((inLane.length - left) / inLane.length) * 100 : 0}%` }} />
                      </span>
                    </button>
                    {!isFolded && (
                      <div className="grid gap-2 p-1.5 pt-0" style={gridCols}>
                        {cols.map((stage) => cell(stage, sortByPriority(inLane.filter((c) => stageOf(c) === stage)), lane))}
                      </div>
                    )}
                  </section>
                )
              })}
              {lanes.length === 0 && <p className="border border-[var(--line)] bg-white px-3 py-6 text-center text-[12.5px] text-[var(--muted)]">No cases match.</p>}
            </div>
          ) : (
            <div className="grid gap-2" style={gridCols}>
              {cols.map((stage) => cell(stage, sortByPriority(shown.filter((c) => stageOf(c) === stage))))}
            </div>
          )}
        </div>
      </div>
      </>}

      <Dialog open={!!ask} onClose={() => setAsk(null)}
        title={ask?.kind === 'fail' ? `Record a failure · ${nameOf(ask.card)}` : ask?.kind === 'build' ? 'Which build has the fix?' : ask?.kind === 'block' ? `What is blocking ${ask.card.ticket?.key ?? 'it'}?` : 'What did the retest show?'}>
        {ask && (
          <form className="space-y-3" onSubmit={(e) => {
            e.preventDefault()
            const a = ask
            setAsk(null)
            void perform(a.card, a.to, a.kind === 'build' ? { build: build.trim() } : { note: text.trim() || undefined, build: build.trim() || undefined })
          }}>
            {ask.kind !== 'build' && (
              <label className="block"><span className="label">{ask.kind === 'fail' ? 'What happened' : ask.kind === 'block' ? 'What is blocking it' : 'Note for the developer'}</span>
                <textarea autoFocus required={ask.kind === 'block'} minLength={ask.kind === 'block' ? 3 : undefined} rows={3} value={text} onChange={(e) => setText(e.target.value)} className="input mt-1 w-full" />
              </label>
            )}
            {ask.kind !== 'note' && ask.kind !== 'block' && (
              <label className="block"><span className="label">{ask.kind === 'build' ? 'Build' : 'Build tested (optional)'}</span>
                <input autoFocus={ask.kind === 'build'} required={ask.kind === 'build'} value={build} onChange={(e) => setBuild(e.target.value)} placeholder="e.g. b39a5eab1" className="input mono mt-1 w-full" />
              </label>
            )}
            {ask.kind === 'fail' && <p className="text-[12px] text-[var(--muted)]">A ticket is raised for it, unless one is already open.</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAsk(null)} className="btn">Cancel</button>
              <button className="btn btn-primary">{ask.kind === 'fail' ? 'Record fail' : ask.kind === 'build' ? 'Ready for retest' : ask.kind === 'block' ? 'Mark blocked' : 'Reopen ticket'}</button>
            </div>
          </form>
        )}
      </Dialog>

      <CaseDrawer nav={nav} ticketFirst={mode === 'fix'} caseId={cards.find((c) => c.id === open)?.case_id ?? null} ticketId={cards.find((c) => c.id === open)?.ticket?.id ?? null} onClose={() => setOpen(null)} role={role} people={people} sprints={sprints} active={active} />
    </div>
  )
}
