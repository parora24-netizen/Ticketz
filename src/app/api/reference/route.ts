import { NextResponse } from 'next/server'
import { SCOPES } from '@/lib/ci-api'
import { CHANGE_FIELDS, CREATE_FIELDS } from '@/lib/tickets-schema'
import { TICKET_STATES, TRANSITIONS } from '@/lib/workflow/ticket-machine'

/** GET /api/reference: every route, its fields, the enums and the limits. No token needed. */
export function GET() {
  return NextResponse.json({
    auth: 'Authorization: Bearer <token from Admin > CI tokens>. GET /api/me says which token, who it acts as and its scopes.',
    scopes: { all: SCOPES, runner_default: ['read', 'create', 'comment', 'automation'], person_default: ['read', 'create', 'update', 'assign', 'comment'] },
    enums: {
      ticket_kind: ['defect', 'test_mismatch', 'task'], ticket_state: TICKET_STATES, severity: ['Critical', 'High', 'Medium', 'Low'],
      transitions: TRANSITIONS, automation_status: ['not_automated', 'in_progress', 'automated', 'blocked'],
      automation_block: ['needs_write', 'needs_server', 'needs_account', 'needs_mailbox', 'needs_text', 'control_gone', 'screen_hold', 'other'],
      ask_kind: ['need', 'question', 'decision'], ask_state: ['open (status requested for a need; suite when it waits on a suite change)', 'answered (the owner picked an outcome; whoever raised it closes or sends back)', 'closed (GET /api/asks leaves these out unless state=closed, an outcome, done or all)'], ask_outcome: ['edited', 'deferred', 'retired', 'manual', 'access', 'replied', 'duplicate', 'passed (set by Launchpad when the ask closes by itself: every case passed since it was raised, no open ticket)'],
    },
    limits: { comment_body: 5000, ticket_description: 10000, title: 300, bulk_tickets: 200, bulk_cases: 500, results_per_post: 5000 },
    notes: [
      'Unknown fields answer 400 naming the accepted ones. Add ?dry_run=true to a write to see what it would do.',
      'Ticket state changes follow the app\'s rules for the token\'s person (runners move as QA); a refused move answers 409 with the allowed ones.',
      'Every change is recorded as made by the token\'s person.',
      'A ticket\'s sprint: the one sent, else its page\'s sprint, else none.',
      'external_ref is your own id for a ticket, unique per token: posting it again updates that ticket.',
    ],
    routes: [
      { route: 'GET /api/tickets', scope: 'read', query: ['state', 'kind', 'owner', 'accountable', 'created_by', 'area', 'sprint', 'severity', 'tc_id', 'defect_id', 'external_ref', 'updated_since', 'limit'] },
      { route: 'POST /api/tickets', scope: 'create', body: 'one ticket or an array of up to 200', fields: CREATE_FIELDS },
      { route: 'PATCH /api/tickets', scope: 'update (assign for owner/accountable only)', body: '{ keys, set } or { tickets: [{ key, ... }] }' },
      { route: 'GET /api/tickets/{key}', scope: 'read', returns: 'the ticket, history and comments' },
      { route: 'PATCH /api/tickets/{key}', scope: 'update (assign for owner/accountable only)', fields: CHANGE_FIELDS },
      { route: 'POST /api/tickets/{key}/comments', scope: 'comment', fields: ['body'] },
      { route: 'POST /api/tickets/{key}/retest', scope: 'create', fields: ['result', 'build', 'run_id', 'note', 'url'] },
      { route: 'POST /api/tickets/{key}/cancel', scope: 'create', fields: ['reason'], note: 'only for tickets this token or its person raised' },
      { route: 'GET /api/cases', scope: 'read', note: 'retired cases are left out unless retired=true (only them) or all, or the call reads changes (updated_since, text_updated_since, tc_id), so a sync sees a case retire: each case has retired, retired_at, retired_reason' }, { route: 'PATCH /api/cases', scope: 'automation', note: 'automation fields; with the cases scope, text changes instead (each item one or the other)' }, { route: 'PATCH /api/cases/{tc_id}', scope: 'automation', note: 'automation fields; with the cases scope: title, preconditions, steps, test_data, expected, priority, retired / retired_as / retired_reason, comment, and revision (409 if the case changed since); dry_run honoured' }, { route: 'POST /api/cases', scope: 'cases', note: 'zone, page, title, and optionally preconditions, steps, test_data, expected, priority, test_type, tester, scenario_id, comment; answers 201 { tc_id }; dry_run honoured' },
      { route: 'POST /api/cases/{tc_id}/comments', scope: 'comment' },
      { route: 'POST /api/results', scope: 'create', note: 'each result may carry spec_file, title, tags, started_at, worker, retries, outcome (passed, failed, known_defect, not_tested, timed_out, interrupted), not_tested_reason, error_head, defect_id, fixture_engine, artifacts; unknown fields come back as ignored_fields; results for retired cases are not recorded and come back as retired; retests_closed and passed_closed name the tickets a pass closed: passed_closed are those not started or in fix whose every case has passed since the ticket was raised or last moved, with neither automation nor a tester reporting a failure' }, { route: 'GET /api/results', scope: 'read' },
      { route: 'GET /api/runs', scope: 'read', query: ['kind', 'since', 'run_id', 'limit'] }, { route: 'POST /api/runs', scope: 'automation', note: 'start a run, keyed by run_id; again updates it' },
      { route: 'GET|PATCH /api/runs/{run_id}', scope: 'read|automation', note: 'progress, end (exit: finished, killed, gave_up, refused) and environment counters' },
      { route: 'GET|POST /api/runs/{run_id}/phases', scope: 'read|automation' }, { route: 'GET|POST /api/runs/{run_id}/steps', scope: 'read|automation', note: 'waits by site, up to 5,000 per post' },
      { route: 'GET /api/runs/{run_id}/results', scope: 'read', query: ['outcome', 'zone', 'page'] }, { route: 'GET /api/cases/{tc_id}/history', scope: 'read' },
      { route: 'GET|POST /api/asks', scope: 'read|create' }, { route: 'GET|PATCH /api/asks/{key}', scope: 'read|update' },
      { route: 'GET /api/notes', scope: 'read', query: ['zone', 'page', 'owner', 'written (true|false)'], returns: 'Where we stand: per zone (page null) and per page, working and gaps lines, owner, updated_at/by, and cases {passed, failed, not_run, with_ticket, deferred, failed_with_ticket, tickets_without_case}; with_ticket is passing cases with an open or retest ticket plus such tickets with no case on the page (not in passed); deferred cases are not in the others' },
      { route: 'PATCH /api/notes', scope: 'update', body: '{ notes: [{ zone, page?, working?, gaps? }] } up to 200; leave out page for the zone line; leave out a field to keep it, "" clears it; dry_run=true' },
      { route: 'GET /api/events', scope: 'read', query: ['since', 'limit'] },
      { route: 'GET|POST /api/prs', scope: 'read|create' }, { route: 'PATCH /api/prs/{key}', scope: 'update' },
      { route: 'GET /api/screens', scope: 'read' }, { route: 'PUT /api/screens/{zone}/{page}', scope: 'update' },
      { route: 'GET /api/runner', scope: 'read' }, { route: 'POST /api/runner/heartbeat', scope: 'automation' }, { route: 'POST /api/runner/events', scope: 'automation' },
      { route: 'GET /api/inbox', scope: 'read', query: ['owner'] }, { route: 'GET /api/audit', scope: 'read' },
      { route: 'GET /api/team', scope: 'read' }, { route: 'GET /api/me', scope: 'read' }, { route: 'GET /api/reference', scope: 'none' },
    ],
  })
}
