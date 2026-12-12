import 'server-only'
import { cache } from 'react'
import { unstable_cache } from 'next/cache'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import type { Automation, CaseForStage, Priority, RunResult } from '@/lib/workflow/case-stage'
import type { TicketState } from '@/lib/workflow/ticket-machine'


export type Area = { id: string; zone: string; page: string; sort: number; in_release?: boolean; owner_id?: string | null; due_on?: string | null; cases_done_on?: string | null; automate_due_on?: string | null }
export type Sprint = {
  id: string
  owner_id?: string | null
  owner_all?: boolean
  name: string
  starts_on: string
  ends_on: string
  status: 'planned' | 'active' | 'closed'
  goal: string | null
  kind: 'triage' | 'test' | 'fix' | 'regression'
}
export type CaseRow = {
  id: string
  tc_id: string
  legacy_tc_id: string | null // the ID before the renumbering, for now
  scenario_id: string | null
  requirement_id: string | null
  title: string
  priority: Priority
  automation: Automation
  area_id: string
  source_page: string | null
  zone: string
  page: string
  area_sort: number
  auto_result: RunResult | null
  auto_at: string | null
  auto_sprint_id: string | null
  manual_result: RunResult | null
  manual_at: string | null
  manual_sprint_id: string | null
  tester_id: string | null
  tester_name: string | null
  needs_detail?: boolean | null
  automation_block?: string | null
  /** The latest automated result's note (a skip's reason, a failure's error). */
  auto_note?: string | null
  /** Open asks this case waits on, e.g. ["ASK-87"]. */
  waiting_asks?: string[] | null
  open_fix: number
  awaiting_retest: number
}
export type TicketRow = {
  id: string
  key: string
  legacy_key: string | null // the key before the renumbering, for now
  kind: 'defect' | 'test_mismatch' | 'task'
  case_id: string | null
  title: string
  /** Not in the lists (loadTickets): it was 40% of their data and nothing there shows it. */
  description?: string | null
  severity: Priority
  state: TicketState
  owner_id: string | null
  owner_name: string | null
  found_in_sprint_id: string | null
  current_sprint_id: string | null
  fixed_in_build: string | null
  defer_reason: string | null
  logged_on: string
  updated_at: string
  tc_id: string | null
  zone: string | null
  page: string | null
  area_id: string | null
  blocked_reason: string | null
  /** The ask a blocked ticket waits on. */
  blocked_ask?: string | null
  blocked_at: string | null
  created_by?: string | null // who raised it
  /** Marked by a lead as what the team works on first. */
  focus?: boolean
  /** Who retests it: the ticket's own tester, else its test case's (from ticket_list). */
  tester_id?: string | null
  tester_name?: string | null
}
export type Person = { id: string; name: string; email: string | null; role: 'lead' | 'dev' | 'qa'; active: boolean }

type Page<T> = (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>

/**
 * The big team-wide lists (every case, every ticket, every ticket move, every manual result) are
 * the same for everyone, so the server keeps one copy, 1,000 rows to a piece (each well under the
 * cache's 2 MB per entry), for up to a minute, instead of re-reading 1 to 2 MB from the database on
 * every page view. A change made in the app clears them at once: every write ends in
 * revalidatePath('/', 'layout'), which these entries honour. The runner's and agents' changes through
 * the API show within the minute. Pages that read them check who is signed in first.
 */
type SharedList = 'cases' | 'tickets' | 'ticket_events' | 'manual_runs'
const sharedPage = unstable_cache(async (list: SharedList, page: number): Promise<unknown[]> => {
  const db = createServiceClient()
  const from = page * 1000, to = from + 999
  const q = list === 'cases' ? db.from('case_latest').select('*').order('area_sort').order('tc_id').range(from, to)
    : list === 'tickets' ? db.from('ticket_list').select(TICKET_LIST_COLUMNS).is('roadmap_task_id', null).order('logged_on', { ascending: false }).order('key').range(from, to)
    : list === 'ticket_events' ? db.from('ticket_events').select('ticket_id, to_state, at').order('at').order('id').range(from, to)
    : db.from('test_runs').select('case_id, result, recorded_at').eq('kind', 'manual').order('recorded_at').order('id').range(from, to)
  const { data, error } = await q
  if (error) throw new Error(error.message)
  return data ?? []
}, ['launchpad-shared-list-v2'], { revalidate: 60, tags: ['shared-lists'] })

/** A whole shared list, its pieces read three at a time. */
async function sharedList<T>(list: SharedList): Promise<T[]> {
  const out: T[] = []
  for (let page = 0; ; page += 3) {
    const pieces = await Promise.all([page, page + 1, page + 2].map((p) => sharedPage(list, p)))
    for (const rows of pieces) {
      out.push(...(rows as T[]))
      if (rows.length < 1000) return out
    }
  }
}

/**
 * Reads every row past PostgREST's 1,000-row page limit, three pages at a time: the pages go out
 * together, so a table of up to 3,000 rows is one wait instead of three.
 */
export async function fetchAll<T>(page: Page<T>): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += 3000) {
    const pages = await Promise.all([0, 1000, 2000].map((o) => page(from + o, from + o + 999)))
    for (const { data, error } of pages) {
      if (error) throw new Error(error.message)
      out.push(...(data ?? []))
      if (!data || data.length < 1000) return out
    }
  }
}

export const loadAreas = cache(async function loadAreas(): Promise<Area[]> {
  const supabase = await createClient()
  const { data, error } = await supabase.from('areas').select('*').order('sort')
  if (error) throw new Error(error.message)
  return data as Area[]
})

export const loadSprints = cache(async function loadSprints(): Promise<Sprint[]> {
  const supabase = await createClient()
  const { data, error } = await supabase.from('sprints').select('*').order('starts_on')
  if (error) throw new Error(error.message)
  return data as Sprint[]
})

export const loadSprintAreas = cache(async function loadSprintAreas(): Promise<{ sprint_id: string; area_id: string }[]> {
  const supabase = await createClient()
  const { data, error } = await supabase.from('sprint_areas').select('sprint_id, area_id')
  if (error) throw new Error(error.message)
  return data ?? []
})

/** Testers set on tickets that have no test case (ticket id → person id). */
/** An open ask a case waits on, for "Waiting · ASK-87" with its owner and question on hover. */
export type WaitingAsk = { key: string; title: string; owner: string | null }

/** The open asks behind these cases' waiting_asks, by key. */
/** The asks cases can wait on: given cases, theirs; given none, every open ask (it need not wait for the cases). */
export async function loadWaitingAsks(cases?: { waiting_asks?: string[] | null }[]): Promise<Map<string, WaitingAsk>> {
  const keys = cases ? [...new Set(cases.flatMap((c) => c.waiting_asks ?? []))] : null
  if (keys && !keys.length) return new Map()
  const supabase = await createClient()
  const q = supabase.from('asks').select('key, title, owner:people!asks_owner_id_fkey(name)')
  const { data } = await (keys ? q.in('key', keys) : q.eq('state', 'open').limit(5000))
  return new Map((data ?? []).map((a) => [a.key as string, { key: a.key as string, title: a.title as string, owner: (a.owner as unknown as { name: string } | null)?.name ?? null }]))
}

/** A case is waiting on an ask when its latest automated result is a skip and an ask is still open. */
export const waitingOn = (c: { auto_result: string | null; waiting_asks?: string[] | null }, asks: Map<string, WaitingAsk>): WaitingAsk[] =>
  c.auto_result === 'skipped' ? (c.waiting_asks ?? []).map((k) => asks.get(k)).filter((a): a is WaitingAsk => !!a) : []

export const loadTicketTesters = cache(async function loadTicketTesters(): Promise<Map<string, string>> {
  const supabase = await createClient()
  const { data } = await supabase.from('tickets').select('id, tester_id').not('tester_id', 'is', null)
  return new Map((data ?? []).map((t) => [t.id as string, t.tester_id as string]))
})

export const loadPeople = cache(async function loadPeople(): Promise<Person[]> {
  const supabase = await createClient()
  const { data, error } = await supabase.from('people').select('id, name, email, role, active').order('name')
  if (error) throw new Error(error.message)
  return data as Person[]
})

export async function loadCases(areaIds?: string[]): Promise<CaseRow[]> {
  // The shared copy of every case; a sprint's pages are picked from it here.
  const all = await sharedList<CaseRow>('cases')
  const keep = areaIds ? new Set(areaIds) : null
  const rows = keep ? all.filter((c) => keep.has(c.area_id)) : [...all]
  // TC_9 before TC_10, which the database's text order would not give.
  return rows.sort((a, b) => a.area_sort - b.area_sort || a.tc_id.localeCompare(b.tc_id, undefined, { numeric: true }))
}

/** Just these test cases, by id: for boards made of tickets, which need only their tickets' cases. */
export async function loadCasesById(ids: string[]): Promise<CaseRow[]> {
  if (!ids.length) return []
  const supabase = await createClient()
  const out: CaseRow[] = []
  for (let i = 0; i < ids.length; i += 300) {
    const { data, error } = await supabase.from('case_latest').select('*').in('id', ids.slice(i, i + 300))
    if (error) throw new Error(error.message)
    out.push(...((data ?? []) as CaseRow[]))
  }
  return out.sort((a, b) => a.area_sort - b.area_sort || a.tc_id.localeCompare(b.tc_id, undefined, { numeric: true }))
}

/** Every release ticket, for lists and counts: everything but the description, which only a ticket's own page reads. Re-platform tickets (ENG) are not in it. */
const TICKET_LIST_COLUMNS = 'id, key, legacy_key, kind, case_id, title, severity, state, owner_id, owner_name, found_in_sprint_id, current_sprint_id, fixed_in_build, defer_reason, logged_on, updated_at, tc_id, zone, page, area_id, blocked_reason, blocked_ask, blocked_at, created_by, focus, tester_id, tester_name'
export const loadTickets = cache(async function loadTickets(): Promise<TicketRow[]> {
  return sharedList<TicketRow>('tickets')
})

/** Which cases got an automated / manual result during a sprint. */
export async function loadSprintRuns(sprintId: string): Promise<{ auto: Set<string>; manual: Set<string> }> {
  const supabase = await createClient()
  const rows = await fetchAll<{ case_id: string; kind: 'auto' | 'manual' }>((from, to) =>
    supabase.from('test_runs').select('case_id, kind').eq('sprint_id', sprintId).range(from, to),
  )
  const auto = new Set<string>()
  const manual = new Set<string>()
  for (const r of rows) (r.kind === 'auto' ? auto : manual).add(r.case_id)
  return { auto, manual }
}

// Every real result counts toward the stage, so sprint runs are no longer needed here; the
// argument stays so callers don't change.
export function toStageInput(c: CaseRow, _runs?: { auto: Set<string>; manual: Set<string> }): CaseForStage {
  return {
    priority: c.priority,
    automation: c.automation,
    auto_result: c.auto_result,
    manual_result: c.manual_result,
    open_fix: c.open_fix,
    awaiting_retest: c.awaiting_retest,
  }
}

/** Testing and fixing run side by side: QA's track (triage, test, regression) and the devs' (fix). */
/** The first test and fix sprints (T1, F1): history, kept for their results and tickets. */
export const isEarlierSprint = (s: { name: string }) => /^[TF]\d+$/.test(s.name)

export type Track = 'qa' | 'dev'
export const trackOf = (s: { kind: Sprint['kind'] }): Track => (s.kind === 'fix' ? 'dev' : 'qa')

/**
 * A track's running sprint: the one marked active, else the one whose dates cover today. Without a
 * track, QA's, else the devs' (weeks with only a fix sprint running).
 */
export function currentSprint(sprints: Sprint[], today = new Date().toISOString().slice(0, 10), track?: Track): Sprint | null {
  if (!track) return currentSprint(sprints, today, 'qa') ?? currentSprint(sprints, today, 'dev')
  const mine = sprints.filter((s) => trackOf(s) === track)
  return (
    mine.find((s) => s.status === 'active') ??
    mine.find((s) => s.starts_on <= today && today <= s.ends_on && s.status !== 'closed') ??
    null
  )
}

/** The running sprint on each track (QA first), for headers and tabs. */
export function runningSprints(sprints: Sprint[], today = new Date().toISOString().slice(0, 10)): Sprint[] {
  return (['qa', 'dev'] as const).map((t) => currentSprint(sprints, today, t)).filter((s): s is Sprint => !!s)
}

/** "1 day left", "3 days left", "due today", or once past it "2 days late". */
export function daysLeft(date: string): string {
  const n = daysUntil(date)
  if (n < 0) return n === -1 ? '1 day late' : `${-n} days late`
  if (n === 0) return 'due today'
  return n === 1 ? '1 day left' : `${n} days left`
}

export function daysUntil(date: string, today = new Date()): number {
  const ms = Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today.toISOString().slice(0, 10)}T00:00:00Z`)
  return Math.round(ms / 864e5)
}

export function fmtDate(d: string | null): string {
  if (!d) return '—'
  const dt = new Date(d.length === 10 ? `${d}T00:00:00Z` : d)
  return dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
}

export type Activity = {
  kind: 'ticket' | 'comment' | 'result' | 'case' | 'task'
  at: string
  actor_id: string | null
  subject_owner_id: string | null
  ref: string
  title: string
  what: string
  detail: string | null
}

export async function loadActivity(since: Date, limit = 1000): Promise<Activity[]> {
  const supabase = await createClient()
  const { data, error } = await supabase.from('activity').select('*').gte('at', since.toISOString()).order('at', { ascending: false }).limit(limit)
  if (error) throw new Error(error.message)
  return (data ?? []) as Activity[]
}

export type PlanTask = { id: string; num: number; phase: string; title: string; owner_label: string; owner_id: string | null; due_on: string; status: string; sprint_id: string | null; note: string | null }

export const loadTasks = cache(async function loadTasks(): Promise<PlanTask[]> {
  const supabase = await createClient()
  const { data, error } = await supabase.from('plan_tasks').select('id, num, phase, title, owner_label, owner_id, due_on, status, sprint_id, note').order('num')
  if (error) throw new Error(error.message)
  return (data ?? []) as PlanTask[]
})

export function timeAgo(iso: string, now = new Date()): string {
  const mins = Math.round((now.getTime() - Date.parse(iso)) / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const h = Math.round(mins / 60)
  if (h < 24) return `${h}h ago`
  return `${Math.round(h / 24)}d ago`
}

export const loadTicketEvents = cache(async function loadTicketEvents(): Promise<{ ticket_id: string; to_state: string; at: string }[]> {
  return sharedList('ticket_events')
})

export const loadManualRuns = cache(async function loadManualRuns(): Promise<{ case_id: string; result: string; recorded_at: string }[]> {
  return sharedList('manual_runs')
})

/** Every result recorded in a sprint, with its time, for the sprint's daily chart. */
export async function loadSprintRunTimes(sprintId: string): Promise<{ case_id: string; result: string; recorded_at: string }[]> {
  const supabase = await createClient()
  return fetchAll((from, to) =>
    supabase.from('test_runs').select('case_id, result, recorded_at').eq('sprint_id', sprintId).order('recorded_at').range(from, to),
  )
}

export type Release = { name: string; release_on: string; go_no_go_on: string; original_release_on: string }

/** The release's dates. They move when sprints spill over, so they live in the database. */
export type Holiday = { day: string; name: string }
export const loadHolidays = cache(async function loadHolidays(): Promise<Holiday[]> {
  const supabase = await createClient()
  const { data, error } = await supabase.from('holidays').select('day, name').order('day')
  if (error) throw new Error(error.message)
  return (data ?? []) as Holiday[]
})

export const loadRelease = cache(async function loadRelease(): Promise<Release> {
  const supabase = await createClient()
  const { data, error } = await supabase.from('release_settings').select('name, release_on, go_no_go_on, original_release_on').eq('id', 1).single()
  if (error) throw new Error(error.message)
  return data as Release
})

export type ScheduleChange = { id: number; kind: string; summary: string; reason: string | null; at: string; actor: string | null; sprint_id: string | null }

export const loadScheduleChanges = cache(async function loadScheduleChanges(): Promise<ScheduleChange[]> {
  const supabase = await createClient()
  const { data, error } = await supabase.from('schedule_changes').select('id, kind, summary, reason, at, sprint_id, people(name)').order('at', { ascending: false }).limit(100)
  if (error) throw new Error(error.message)
  return (data ?? []).map((r) => ({ id: r.id, kind: r.kind, summary: r.summary, reason: r.reason, at: r.at, sprint_id: r.sprint_id, actor: (r.people as unknown as { name: string } | null)?.name ?? null }))
})
