import { casesByAnyId, currentTcIds } from '@/lib/ids'
import { createHash } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { currentSprint, type Sprint } from '@/lib/data'
import { ResultsPayload, bearer, lastPerCase } from '@/lib/results'
import { addComment, authenticate, ciActor, raiseTicket, type Caller } from '@/lib/ci-api'
import { retestPasses } from '@/lib/automation-loop'
import { closePassedTickets } from '@/lib/close-passed'
import { ResultsQuery, failureKind, readQuery } from '@/lib/tickets-api'
import { mismatch, type RunResult } from '@/lib/workflow/case-stage'
import { RESULT_FIELDS, resultOf } from '@/lib/runs'

// The mismatch kinds as PostgREST filters, matching mismatch() in case-stage.
const TYPE_I = 'auto_result.in.(failed,known_defect),manual_result.eq.passed'
const TYPE_II = 'auto_result.eq.passed,manual_result.eq.failed'

const one = <T,>(v: unknown): T | null => ((Array.isArray(v) ? v[0] ?? null : v) as T | null)

/**
 * GET /api/results: results recorded in Launchpad, automated and manual. With latest=true, each
 * case's latest automated and manual result (tc_id, updated_since and mismatch filter it); otherwise every
 * result, oldest first, filtered by tc_id, kind, result, sprint, run_id, defect_id, updated_since.
 * limit (max 1000) and offset page through either.
 */
export async function GET(request: NextRequest) {
  const caller = await authenticate(request)
  if (caller instanceof NextResponse) return caller
  const q = readQuery(ResultsQuery, request.nextUrl.searchParams)
  if (!q.success) return NextResponse.json({ error: 'Invalid query', issues: q.error.issues.slice(0, 10) }, { status: 400 })
  const f = q.data
  const { data: sprints } = await caller.db.from('sprints').select('id, name')
  const sprintName = new Map((sprints ?? []).map((s) => [s.id as string, s.name as string]))
  if ((f.zone || f.page) && !f.latest) return NextResponse.json({ error: 'zone and page work with latest=true' }, { status: 400 })
  const range = [f.offset, f.offset + f.limit - 1] as const

  if (f.latest) {
    let query = caller.db.from('case_latest')
      .select('tc_id, legacy_tc_id, zone, page, tester_name, auto_result, auto_at, auto_sprint_id, manual_result, manual_at, manual_sprint_id, open_fix, awaiting_retest', { count: 'exact' })
      .order('tc_id').range(...range)
    if (f.tc_id?.length) query = query.in('tc_id', await currentTcIds(caller.db, f.tc_id))
    if (f.updated_since) query = query.or(`auto_at.gte.${f.updated_since},manual_at.gte.${f.updated_since}`)
    if (f.zone) query = query.ilike('zone', f.zone.replace(/[%_]/g, ''))
    if (f.page) query = query.ilike('page', f.page.replace(/[%_]/g, ''))
    if (f.result?.length) {
      const bad = f.result.find((r) => !RUN_RESULTS.includes(r))
      if (bad) return NextResponse.json({ error: `result "${bad}" is not one of ${RUN_RESULTS.join(', ')}` }, { status: 400 })
      const values = f.result.join(',')
      query = query.or(`auto_result.in.(${values}),manual_result.in.(${values})`)
    }
    if (f.mismatch === 'type_i') query = query.or(`and(${TYPE_I})`)
    if (f.mismatch === 'type_ii') query = query.or(`and(${TYPE_II})`)
    if (f.mismatch === 'any') query = query.or(`and(${TYPE_I}),and(${TYPE_II})`)
    const { data, error, count } = await query
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    const latest = (r: string | null, at: string | null, sprint: string | null) => (r ? { result: r, at, sprint: sprint ? sprintName.get(sprint) ?? null : null } : null)
    return NextResponse.json({
      total: count ?? data.length,
      offset: f.offset,
      cases: data.map((c) => ({
        tc_id: c.tc_id, legacy_tc_id: c.legacy_tc_id, area: `${c.zone} · ${c.page}`, tester: c.tester_name,
        auto: latest(c.auto_result, c.auto_at, c.auto_sprint_id), manual: latest(c.manual_result, c.manual_at, c.manual_sprint_id),
        open_tickets: c.open_fix + c.awaiting_retest,
        mismatch: mismatch(c.auto_result as RunResult | null, c.manual_result as RunResult | null),
      })),
    })
  }

  let query = caller.db.from('test_runs')
    .select('kind, result, build, run_id, defect_id, note, url, duration_ms, sprint_id, recorded_at, test_cases!inner(tc_id), people(name)', { count: 'exact' })
    .order('recorded_at').order('id').range(...range)
  if (f.tc_id?.length) query = query.in('test_cases.tc_id', await currentTcIds(caller.db, f.tc_id))
  if (f.kind) query = query.eq('kind', f.kind)
  if (f.result?.length) query = query.in('result', f.result)
  if (f.run_id) query = query.eq('run_id', f.run_id)
  if (f.defect_id) query = query.eq('defect_id', f.defect_id)
  if (f.updated_since) query = query.gte('recorded_at', f.updated_since)
  if (f.sprint) {
    const id = (sprints ?? []).find((s) => String(s.name).toLowerCase() === f.sprint!.toLowerCase())?.id
    if (!id) return NextResponse.json({ error: `No sprint ${f.sprint}` }, { status: 404 })
    query = query.eq('sprint_id', id)
  }
  const { data, error, count } = await query
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({
    total: count ?? data.length,
    offset: f.offset,
    results: data.map((r) => ({
      tc_id: one<{ tc_id: string }>(r.test_cases)?.tc_id ?? null, kind: r.kind, result: r.result,
      build: r.build, run_id: r.run_id, defect_id: r.defect_id, note: r.note, url: r.url, duration_ms: r.duration_ms,
      sprint: r.sprint_id ? sprintName.get(r.sprint_id) ?? null : null,
      by: r.kind === 'auto' ? 'CI' : one<{ name: string }>(r.people)?.name ?? null, recorded_at: r.recorded_at,
    })),
  })
}

const MAX_RAISED = 200
const RUN_RESULTS = ['passed', 'failed', 'skipped', 'known_defect', 'blocked']

/**
 * POST /api/results — the automated suite reports a run.
 * Auth: `Authorization: Bearer <token from Admin>`. Results land in the running sprint.
 */
export async function POST(request: NextRequest) {
  const token = bearer(request.headers.get('authorization'))
  if (!token) return NextResponse.json({ error: 'Missing bearer token' }, { status: 401 })
  const supabase = createServiceClient()
  const hash = createHash('sha256').update(token).digest('hex')
  const { data: tok } = await supabase.from('ci_tokens').select('id, created_by, person_id, role').eq('token_hash', hash).is('revoked_at', null).maybeSingle()
  if (!tok) return NextResponse.json({ error: 'Unknown or revoked token' }, { status: 401 })

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Body must be JSON' }, { status: 400 })
  }
  const parsed = ResultsPayload.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid payload', issues: parsed.error.issues.slice(0, 20) }, { status: 400 })
  }
  const { build, run_id } = parsed.data
  // Each result counted as passed, failed, known defect or skipped; its finer outcome is kept beside it.
  const results = lastPerCase(parsed.data.results).map((r) => ({ ...r, status: resultOf(r.outcome, r.status) as typeof r.status }))
  // Fields a result carried that Launchpad does not keep, so a caller can see what was dropped.
  const ignored = [...new Set(((body as { results?: unknown[] }).results ?? []).flatMap((x) => (x && typeof x === 'object' ? Object.keys(x) : [])).filter((k) => !RESULT_FIELDS.includes(k)))]

  const ids = results.map((r) => r.tc_id)
  // By current ID or, for now, the old one the suite's tags still carry.
  const found = await casesByAnyId(supabase, ids).catch((e: Error) => e)
  if (found instanceof Error) return NextResponse.json({ error: found.message }, { status: 500 })
  // A retired case is out of the release: its results are not recorded and its failures raise nothing.
  const retired = [...found].filter(([, c]) => c.retired_at).map(([id]) => id)
  const caseIds = new Map([...found].filter(([, c]) => !c.retired_at))

  const { data: sprints } = await supabase.from('sprints').select('*')
  const sprint = currentSprint((sprints ?? []) as Sprint[])
  const rows = results.flatMap((r) => {
    const c = caseIds.get(r.tc_id)
    if (!c) return []
    return [{
      case_id: c.id,
      kind: 'auto' as const,
      result: r.status,
      build,
      run_id,
      sprint_id: sprint?.id ?? null,
      duration_ms: r.duration_ms ?? null,
      ci_token_id: tok.id,
      note: r.error ?? null,
      url: r.url ?? null,
      defect_id: r.defect_id ?? null,
      spec_file: r.spec_file ?? null, test_title: r.title ?? null, tags: r.tags ?? null, started_at: r.started_at ?? null, worker: r.worker ?? null,
      retries: r.retries ?? null, outcome: r.outcome ?? null, not_tested_reason: r.not_tested_reason ?? null, error_head: r.error_head ?? null,
      fixture_engine: r.fixture_engine ?? null, artifacts: r.artifacts ?? null,
    }]
  })
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await supabase.from('test_runs').insert(rows.slice(i, i + 500))
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  }
  // A result that names its ask links the case to it, so the case shows as waiting on that ask.
  const askKeys = [...new Set(results.filter((r) => r.ask_id && caseIds.has(r.tc_id)).map((r) => r.ask_id!.toUpperCase()))]
  const asks_linked: string[] = []
  const asks_not_open: string[] = []
  if (askKeys.length) {
    const { data: open } = await supabase.from('asks').select('id, key').in('key', askKeys).eq('state', 'open')
    const idOf = new Map((open ?? []).map((a) => [a.key as string, a.id as string]))
    asks_not_open.push(...askKeys.filter((k) => !idOf.has(k)))
    const links = results.filter((r) => r.ask_id && idOf.has(r.ask_id.toUpperCase()) && caseIds.has(r.tc_id))
      .map((r) => ({ ask_id: idOf.get(r.ask_id!.toUpperCase())!, case_id: caseIds.get(r.tc_id)!.id }))
    if (links.length) {
      const { error } = await supabase.from('ask_cases').upsert(links, { onConflict: 'ask_id,case_id', ignoreDuplicates: true })
      if (error) return NextResponse.json({ error: error.message }, { status: 500 })
      asks_linked.push(...new Set(links.map((l) => [...idOf].find(([, id]) => id === l.ask_id)![0])))
    }
  }

  // A case that has automated results is automated, unless someone has said it is blocked or cannot be.
  const newlyAutomated = [...caseIds.values()].filter((c) => c.automation === 'not_automated' || c.automation === 'in_progress').map((c) => c.id)
  if (newlyAutomated.length) await supabase.from('test_cases').update({ automation: 'automated' }).in('id', newlyAutomated)
  await supabase.from('ci_tokens').update({ last_used_at: new Date().toISOString() }).eq('id', tok.id)

  // Every automated failure gets a ticket, or a comment on the one already open (for its defect, or
  // its case), or reopens its closed one of the same kind: a mismatch if the latest manual test
  // passed, else a defect. A known_defect result raises nothing. Past MAX_RAISED in
  // one call the rest are counted, not raised, so a mass failure cannot time the call out.
  const tickets: { tc_id: string; key?: string; created?: boolean; reopened?: boolean; error?: string }[] = []
  const failures = results.filter((x) => x.status === 'failed' && caseIds.has(x.tc_id))
  const caller = { db: supabase, tokenId: tok.id, actorId: (tok.person_id as string | null) ?? await ciActor(supabase, tok.created_by as string | null), role: tok.role as 'runner' | 'tester' }
  const raising = failures.slice(0, MAX_RAISED)
  const { data: latest } = raising.length
    ? await supabase.from('case_latest').select('id, manual_result').in('id', raising.map((r) => caseIds.get(r.tc_id)!.id))
    : { data: [] }
  const manual = new Map((latest ?? []).map((c) => [c.id as string, c.manual_result as string | null]))
  for (const r of raising) {
    const res = await raiseTicket(caller, { tc_id: r.tc_id, kind: failureKind(manual.get(caseIds.get(r.tc_id)!.id)), build, run_id, error: r.error, url: r.url, defect_id: r.defect_id }, { anyOpenTicket: true })
    tickets.push('error' in res ? { tc_id: r.tc_id, error: res.error } : { tc_id: r.tc_id, key: res.key, created: res.created, ...(res.reopened ? { reopened: true } : {}) })
  }

  // A pass on the fixed build (or a later one) closes a ticket that is ready for retest; a later
  // failure reopens it through the raising above.
  const passedIds = rows.filter((r) => r.result === 'passed').map((r) => r.case_id)
  const retests_closed = await closeRetests(supabase, caller, passedIds, build ?? null)
  // A pass also closes a ticket not started or in fix, once nothing on it is failing.
  const passed_closed = await closePassedTickets(supabase, passedIds, caller.actorId)
  await supabase.from('api_log').insert({ token_id: tok.id, method: 'POST', path: '/api/results', summary: `Posted ${rows.length} results${build ? ` on ${build}` : ''}${retests_closed.length + passed_closed.length ? `; closed ${[...retests_closed, ...passed_closed].join(', ')}` : ''}`, details: { run_id, tickets: tickets.length } })

  return NextResponse.json({
    recorded: rows.length,
    ...(ignored.length ? { ignored_fields: ignored, accepted_fields: RESULT_FIELDS } : {}),
    retests_closed,
    passed_closed,
    ...(asks_linked.length ? { asks_linked } : {}),
    ...(asks_not_open.length ? { asks_not_open, asks_not_open_note: 'These asks are not open (answered, declined or unknown): the cases were not linked.' } : {}),
    sprint: sprint?.name ?? null,
    unmatched: ids.filter((id) => !found.has(id)),
    ...(retired.length ? { retired, retired_note: 'These cases are retired or deferred (out of this release): their results were not recorded. Stop running them.' } : {}),
    tickets,
    tickets_not_raised: Math.max(0, failures.length - MAX_RAISED),
  })
}

/** Tickets ready for retest on these cases that this passing run settles: closed, with a comment. */
async function closeRetests(db: ReturnType<typeof createServiceClient>, caller: Caller, caseIds: string[], build: string | null): Promise<string[]> {
  if (!caseIds.length) return []
  const { data: ready } = await db.from('tickets').select('id, key, fixed_in_build').eq('state', 'ready_for_retest').in('case_id', caseIds)
  if (!ready?.length) return []
  const { data: events } = await db.from('ticket_events').select('ticket_id, at').eq('to_state', 'ready_for_retest').in('ticket_id', ready.map((t) => t.id))
  const readyAt = new Map<string, string>()
  for (const e of events ?? []) if (e.at > (readyAt.get(e.ticket_id) ?? '')) readyAt.set(e.ticket_id, e.at)
  const builds = [...new Set([build, ...ready.map((t) => t.fixed_in_build)].filter((b): b is string => !!b))]
  const firstSeen = new Map<string, string>()
  for (const b of builds) {
    const { data } = await db.from('test_runs').select('recorded_at').eq('build', b).order('recorded_at').limit(1).maybeSingle()
    if (data) firstSeen.set(b, data.recorded_at)
  }
  const now = new Date().toISOString()
  const closed: string[] = []
  for (const t of ready) {
    if (!retestPasses({ fixedBuild: t.fixed_in_build, readyAt: readyAt.get(t.id) ?? null }, { build, at: now }, firstSeen)) continue
    const { error } = await db.from('tickets').update({ state: 'closed' }).eq('id', t.id).eq('state', 'ready_for_retest')
    if (error) continue
    await addComment(caller, t.id, `Passed in automation${build ? ` on ${build}` : ''}, so the retest is done and the ticket closed.`)
    closed.push(t.key)
  }
  return closed
}
