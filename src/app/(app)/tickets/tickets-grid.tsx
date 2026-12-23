'use client'

import Link from '@/components/link'
import { useRouter } from 'next/navigation'
import { DataGrid, type Column } from '@/components/grid/data-grid'
import { PriorityChip, StateChip } from '@/components/ui'
import { OPEN_STATES, STATE_LABEL } from '@/lib/workflow/ticket-machine'
import type { BoardTicket } from '@/components/board/ticket-board'
import { deleteRows, setTicketFocus, setTicketTesters, updateTickets } from '../actions'
import { FocusStar } from '@/components/focus'
import { rememberTicketList } from '@/components/ticket-nav'

type Row = BoardTicket & { kind: 'defect' | 'test_mismatch' | 'task'; logged_on: string; sprint_id: string | null; tester_name: string | null; raised_by: string | null; focus?: boolean }
const SEVERITY = ['Critical', 'High', 'Medium', 'Low'].map((p) => ({ value: p, label: p }))

export function TicketsGrid({ rows, people, sprints = [], canTriage, isLead, state, severity, owner, tester, raisedBy, remember = true }: { rows: Row[]; people: { value: string; label: string }[]; sprints?: { value: string; label: string }[]; canTriage: boolean; isLead?: boolean; state?: string; severity?: string; owner?: string; tester?: string; raisedBy?: string; remember?: boolean }) {
  const router = useRouter()
  const owners = [{ value: '__none', label: 'Unassigned' }, ...people]
  const sprintOptions = [{ value: '__none', label: 'No sprint' }, ...sprints]
  const sprintName = new Map(sprints.map((s) => [s.value, s.label]))
  const columns: Column<Row>[] = [
    { key: 'key', header: 'Ticket', width: 170, mono: true, value: (r) => r.key,
      render: (r) => <>{r.focus && <FocusStar className="mr-1" />}<Link href={`/tickets/${encodeURIComponent(r.key)}`} className="font-medium text-[var(--accent)] hover:underline">{r.key}</Link></> },
    { key: 'focus', header: 'Focus', width: 80, value: (r) => (r.focus ? 'Focus' : 'Not focus'), render: (r) => (r.focus ? <FocusStar /> : null) },
    { key: 'title', header: 'Title', width: 360, value: (r) => r.title, edit: canTriage ? { field: 'title', kind: 'text' } : undefined },
    { key: 'severity', header: 'Severity', width: 110, sortValue: (r) => ['Critical', 'High', 'Medium', 'Low'].indexOf(r.severity), value: (r) => r.severity, render: (r) => <PriorityChip p={r.severity} />,
      edit: canTriage ? { field: 'severity', kind: 'select', options: SEVERITY } : undefined },
    { key: 'state', header: 'State', width: 140, value: (r) => STATE_LABEL[r.state], render: (r) => <StateChip s={r.state} /> },
    { key: 'owner', header: 'Owner', width: 140, value: (r) => r.owner_name ?? 'Unassigned',
      edit: { field: 'owner_id', kind: 'select', options: owners } },
    { key: 'tester', header: 'Tester', width: 120, value: (r) => r.tester_name ?? (r.case_id ? 'No tester' : ''),
      edit: canTriage ? { field: 'tester_id', kind: 'select', options: owners.map((o) => (o.value === '__none' ? { value: '__none', label: 'No tester' } : o)) } : undefined },
    { key: 'raised_by', header: 'Raised by', width: 120, value: (r) => r.raised_by ?? 'Not recorded' },
    { key: 'sprint', header: 'Sprint', width: 90, value: (r) => (r.sprint_id ? sprintName.get(r.sprint_id) ?? 'Closed sprint' : 'No sprint'),
      edit: canTriage ? { field: 'current_sprint_id', kind: 'select', options: sprintOptions } : undefined },
    { key: 'kind', header: 'Kind', width: 100, value: (r) => (r.kind === 'defect' ? 'Defect' : r.kind === 'task' ? 'Task' : 'Test issue') },
    { key: 'area', header: 'Area', width: 200, value: (r) => (r.zone ? `${r.zone} · ${r.page}` : 'No area') },
    { key: 'logged', header: 'Logged', width: 110, mono: true, value: (r) => r.logged_on },
  ]
  return (
    <DataGrid
      rows={rows}
      columns={columns}
      csvName="tickets"
      remember={remember}
      onView={(shown) => rememberTicketList(shown.map((r) => r.key), shown.length === rows.length ? 'all tickets' : 'your filtered tickets')}
      charts={[
        { key: 'state', title: 'By state', order: Object.values(STATE_LABEL) },
        { key: 'severity', title: 'By severity', order: ['Critical', 'High', 'Medium', 'Low'] },
        { key: 'owner', title: 'By owner' },
        { key: 'raised_by', title: 'By who raised it' },
        { key: 'sprint', title: 'By sprint' },
        { key: 'area', title: 'By area' },
        { key: 'focus', title: 'Focus', order: ['Focus', 'Not focus'] },
      ]}
      defaultFilters={linkFilters(state, severity, owner, tester, raisedBy)}
      defaultSort={[{ key: 'severity', dir: 1 }]}
      emptyText="No tickets match."
      onSave={(ids, patch) => {
        const p: Record<string, string | null> = { ...patch }
        if (p.owner_id === '__none') p.owner_id = null
        if (p.current_sprint_id === '__none') p.current_sprint_id = null
        // The tester belongs to the ticket's test case, so it is saved there.
        if ('tester_id' in p) return setTicketTesters(ids, p.tester_id === '__none' ? null : p.tester_id).then((r) => { if (!r.error) router.refresh(); return r })
        return updateTickets(ids, p as Parameters<typeof updateTickets>[1])
      }}
      bulkFields={canTriage ? [
        { field: 'owner_id', label: 'Assign to', options: owners },
        { field: 'severity', label: 'Set severity', options: SEVERITY },
        { field: 'current_sprint_id', label: 'Move to sprint', options: sprintOptions },
        { field: 'tester_id', label: 'Assign tester', options: owners.map((o) => (o.value === '__none' ? { value: '__none', label: 'No tester' } : o)) },
      ] : []}
      bulkActions={isLead ? [
        { label: '★ Mark as focus', run: (ids) => setTicketFocus(ids, true).then((r) => { if (!r.error) router.refresh(); return r }) },
        { label: 'Take focus off', run: (ids) => setTicketFocus(ids, false).then((r) => { if (!r.error) router.refresh(); return r }) },
        { label: 'Delete', run: (ids) => deleteRows('tickets', ids), confirm: 'Delete {n} tickets for good, with their history and comments? This cannot be undone.' },
      ] : []}
    />
  )
}

/** Filters from a link: state is "open", a state, or several with commas; severity is one of Critical/High/Medium/Low. */
function linkFilters(state?: string, severity?: string, owner?: string, tester?: string, raisedBy?: string): Record<string, string[]> | undefined {
  const f: Record<string, string[]> = {}
  if (raisedBy) f.raised_by = [raisedBy]
  if (owner) f.owner = [owner]
  if (tester) f.tester = [tester]
  const states = state === 'open' ? OPEN_STATES : (state ?? '').split(',').filter((x): x is keyof typeof STATE_LABEL => x in STATE_LABEL)
  if (states.length) f.state = states.map((x) => STATE_LABEL[x])
  if (severity && SEVERITY.some((x) => x.value === severity)) f.severity = [severity]
  return Object.keys(f).length ? f : undefined
}
