import { loadAreaResults, type AreaResult } from '@/lib/area-results'
import { NextResponse, type NextRequest } from 'next/server'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { authenticate, need, type Caller } from '@/lib/ci-api'
import { audit, isDryRun } from '@/lib/automation-server'

/**
 * Where we stand, as on Sprints › Where we stand: for each zone (page: null) and each page in the
 * release, one line on what works well and one on the gaps, with the page's case results.
 *
 * GET /api/notes?zone=&page=&owner=&written=true|false  (read)
 * PATCH /api/notes { notes: [{ zone, page?, working?, gaps? }] }  (update; up to 200; dry_run=true)
 *   Leave out page for the zone's own line. Leave out a field to keep it; "" clears it.
 */

type Area = { id: string; zone: string; page: string; owner_id: string | null }
type Note = { zone: string; area_id: string | null; working: string | null; gaps: string | null; updated_by: string | null; updated_at: string }

async function context(db: Caller['db']) {
  const [{ data: areas }, { data: notes }, { data: people }] = await Promise.all([
    db.from('areas').select('id, zone, page, owner_id').neq('in_release', false).order('sort'),
    db.from('quality_notes').select('zone, area_id, working, gaps, updated_by, updated_at'),
    db.from('people').select('id, name'),
  ])
  return { areas: (areas ?? []) as Area[], notes: (notes ?? []) as Note[], name: new Map((people ?? []).map((p) => [p.id as string, p.name as string])) }
}

const same = (a: string, b: string) => a.trim().toLowerCase().replace(/\s+/g, ' ') === b.trim().toLowerCase().replace(/\s+/g, ' ')

export async function GET(request: NextRequest) {
  const caller = await authenticate(request)
  if (caller instanceof NextResponse) return caller
  const q = request.nextUrl.searchParams
  const { areas, notes, name } = await context(caller.db)
  const results = await loadAreaResults(caller.db)
  const resultOf = new Map(results.map((r) => [r.area_id, r]))
  const noteFor = (zone: string, areaId: string | null) => notes.find((n) => n.zone === zone && n.area_id === areaId)
  const show = (n?: Note) => ({
    working: n?.working ?? null, gaps: n?.gaps ?? null,
    updated_at: n && (n.working || n.gaps) ? n.updated_at : null, updated_by: n?.updated_by ? name.get(n.updated_by) ?? null : null,
  })
  const zones = [...new Set(areas.map((a) => a.zone))]
  let rows = [
    ...zones.map((zone) => {
      const owners = [...new Set(areas.filter((a) => a.zone === zone && a.owner_id).map((a) => name.get(a.owner_id!)))].filter(Boolean)
      return { zone, page: null as string | null, owner: owners.join(', ') || null, ...show(noteFor(zone, null)), cases: null as null | Omit<AreaResult, 'area_id'> }
    }),
    ...areas.map((a) => {
      const r = resultOf.get(a.id)
      return { zone: a.zone, page: a.page as string | null, owner: a.owner_id ? name.get(a.owner_id) ?? null : null, ...show(noteFor(a.zone, a.id)),
        cases: r ? { passed: r.passed, failed: r.failed, not_run: r.not_run, with_ticket: r.with_ticket, deferred: r.deferred, failed_with_ticket: r.failed_with_ticket, tickets_without_case: r.tickets_without_case } : { passed: 0, failed: 0, not_run: 0, with_ticket: 0, deferred: 0, failed_with_ticket: 0, tickets_without_case: 0 } }
    }),
  ]
  if (q.get('zone')) rows = rows.filter((r) => same(r.zone, q.get('zone')!))
  if (q.get('page')) rows = rows.filter((r) => r.page && same(r.page, q.get('page')!))
  if (q.get('owner')) rows = rows.filter((r) => r.owner?.toLowerCase().split(', ').includes(q.get('owner')!.trim().toLowerCase()))
  if (q.get('written') === 'true') rows = rows.filter((r) => r.working || r.gaps)
  if (q.get('written') === 'false') rows = rows.filter((r) => !r.working && !r.gaps)
  return NextResponse.json({ notes: rows })
}

const Line = z.string().trim().max(1000, 'Keep each line under 1,000 characters')
const Patch = z.object({
  notes: z.array(z.object({
    zone: z.string().trim().min(1),
    page: z.string().trim().min(1).nullable().optional(),
    working: Line.optional(),
    gaps: Line.optional(),
  }).refine((n) => n.working !== undefined || n.gaps !== undefined, 'Give working, gaps or both')).min(1).max(200),
})

export async function PATCH(request: NextRequest) {
  const caller = await authenticate(request)
  if (caller instanceof NextResponse) return caller
  const denied = need(caller, 'update')
  if (denied) return denied
  const p = Patch.safeParse(await request.json().catch(() => null))
  if (!p.success) return NextResponse.json({ error: 'Invalid payload', issues: p.error.issues.slice(0, 10) }, { status: 400 })
  const dry = isDryRun(request)
  const { areas, notes } = await context(caller.db)
  const out: { zone: string; page: string | null; status: 'updated' | 'created' | 'unchanged' | 'not_found' | 'would_update' | 'error'; error?: string }[] = []
  for (const n of p.data.notes) {
    const zone = areas.find((a) => same(a.zone, n.zone))?.zone
    const area = zone && n.page ? areas.find((a) => a.zone === zone && same(a.page, n.page!)) : undefined
    if (!zone || (n.page && !area)) { out.push({ zone: n.zone, page: n.page ?? null, status: 'not_found', error: n.page ? `No page "${n.page}" in ${n.zone}` : `No zone "${n.zone}"` }); continue }
    const areaId = area?.id ?? null
    const existing = notes.find((x) => x.zone === zone && x.area_id === areaId)
    const set: { working?: string | null; gaps?: string | null } = {}
    if (n.working !== undefined && (n.working || null) !== (existing?.working ?? null)) set.working = n.working || null
    if (n.gaps !== undefined && (n.gaps || null) !== (existing?.gaps ?? null)) set.gaps = n.gaps || null
    const page = area?.page ?? null
    if (!Object.keys(set).length) { out.push({ zone, page, status: 'unchanged' }); continue }
    if (dry) { out.push({ zone, page, status: 'would_update' }); continue }
    const upd = existing ? caller.db.from('quality_notes').update(set).eq('zone', zone) : null
    const { error } = existing
      ? await (areaId ? upd!.eq('area_id', areaId) : upd!.is('area_id', null))
      : await caller.db.from('quality_notes').insert({ zone, area_id: areaId, ...set })
    out.push(error ? { zone, page, status: 'error', error: error.message } : { zone, page, status: existing ? 'updated' : 'created' })
  }
  const changed = out.filter((o) => o.status === 'updated' || o.status === 'created')
  if (changed.length) {
    revalidatePath('/sprints/notes')
    revalidatePath('/sprints')
    await audit(caller, request, `Where we stand: ${changed.length} line${changed.length === 1 ? '' : 's'} written`, { notes: changed.map((c) => `${c.zone}${c.page ? ` › ${c.page}` : ''}`) })
  }
  return NextResponse.json({ dry_run: dry || undefined, results: out })
}
export const PUT = PATCH
