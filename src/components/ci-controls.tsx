'use client'

import { useState, useTransition } from 'react'
import { toast } from '@/components/toast'
import { revealCiToken } from '@/app/(app)/actions'

const copy = (text: string, what: string) =>
  navigator.clipboard.writeText(text).then(() => toast(`${what} copied`), () => toast('Copy failed; select the text instead', 'error'))

/** A CI token behind dots: Reveal shows it, Copy puts it on the clipboard. */
export function TokenCell({ id, revealable }: { id: string; revealable: boolean }) {
  const [token, setToken] = useState<string | null>(null)
  const [shown, setShown] = useState(false)
  const [pending, start] = useTransition()
  if (!revealable) return <span className="text-[12px] text-[var(--muted)]">Shown once when made</span>

  const get = (then: (t: string) => void) => {
    if (token) return then(token)
    start(async () => {
      const res = await revealCiToken(id)
      if (res.error || !res.token) toast(res.error ?? 'Could not read the token', 'error')
      else { setToken(res.token); then(res.token) }
    })
  }
  return (
    <span className="flex min-w-0 items-center gap-2">
      <code className="mono min-w-0 truncate text-[12px]">{shown && token ? token : 'vqt_••••••••••••••••'}</code>
      <button type="button" disabled={pending} className="btn btn-sm" onClick={() => (shown ? setShown(false) : get(() => setShown(true)))}>
        {shown ? 'Hide' : 'Reveal'}
      </button>
      <button type="button" disabled={pending} className="btn btn-sm" onClick={() => get((t) => void copy(t, 'Token'))}>Copy</button>
    </span>
  )
}

/** How the automated suite posts results, ready to paste into CI. */
export function PayloadExample({ appUrl }: { appUrl: string }) {
  const curl = `curl -X POST "${appUrl}/api/results" \\
  -H "Authorization: Bearer $TRACKER_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{
    "build": "b39a5eab1",
    "run_id": "codebuild-1234",
    "results": [
      { "tc_id": "TC_70", "status": "passed", "duration_ms": 5400 },
      { "tc_id": "TC_71", "status": "failed", "defect_id": "DEF-12", "error": "Expected error text not shown", "url": "https://reports.example/1234#TC_71" },
      { "tc_id": "TC_72", "status": "skipped" },
      { "tc_id": "TC_73", "status": "known_defect" }
    ]
  }'`
  return (
    <section className="card mt-4">
      <header className="flex items-center gap-3 border-b border-[var(--line)] px-4 py-2.5">
        <h2 className="text-[14px] font-semibold text-[var(--navy-ink)]">Posting results</h2>
        <button type="button" className="btn btn-sm ml-auto" onClick={() => void copy(curl, 'Example')}>Copy</button>
      </header>
      <pre className="mono overflow-x-auto bg-[var(--surface-3)] px-4 py-3 text-[12px] leading-relaxed">{curl}</pre>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 border-t border-[var(--line)] px-4 py-3 text-[12.5px]">
        <dt className="mono text-[var(--muted)]">status</dt><dd>passed, failed, skipped or known_defect</dd>
        <dt className="mono text-[var(--muted)]">tc_id</dt><dd>the Test Case ID, e.g. TC_70. Old IDs like TC_FN_070 still work for now; unknown ids come back as unmatched</dd>
        <dt className="mono text-[var(--muted)]">build, run_id</dt><dd>optional; shown on each result</dd>
        <dt className="mono text-[var(--muted)]">limits</dt><dd>up to 5,000 results per call; a test reported twice keeps its last result</dd>
        <dt className="mono text-[var(--muted)]">lands in</dt><dd>the running test sprint; the response lists recorded, sprint and unmatched</dd>
        <dt className="mono text-[var(--muted)]">defect_id</dt><dd>optional; your id for the recorded defect behind a result. Stored on the result; all results with the same defect_id share one ticket</dd>
        <dt className="mono text-[var(--muted)]">ask_id</dt><dd>optional; the open ask a skipped case waits on, e.g. ASK-87. The case is linked to the ask, so it shows as waiting on it (and in waiting_on_asks) until the ask is answered. The reply lists asks_linked, and asks_not_open for any that are answered or unknown</dd>
        <dt className="mono text-[var(--muted)]">tickets</dt><dd>every failed result raises a ticket, adds to the open one, or reopens the closed one, and the response lists them. It is a mismatch (MM-) if the latest manual test passed, else a defect (DEV-). known_defect raises nothing. Up to 200 per call; tickets_not_raised counts any beyond that. raise_tickets is no longer needed</dd>
      </dl>
    </section>
  )
}

/** The tickets API: list, raise, comment and retest, each with a copyable example. */
export function TicketsApiExample({ appUrl }: { appUrl: string }) {
  const auth = '-H "Authorization: Bearer $TRACKER_TOKEN"'
  const calls: { title: string; what: string; curl: string }[] = [
    {
      title: 'List tickets',
      what: 'Filters: state (comma list, or "open"), tc_id (comma list), defect_id (comma list), sprint, severity, kind, updated_since, limit. E.g. which failing tests already have an open ticket.',
      curl: `curl "${appUrl}/api/tickets?state=open&tc_id=TC_70,TC_71" \\
  ${auth}`,
    },
    {
      title: 'Raise a ticket',
      what: 'For a failing test case. If its ticket is open, the failure is added to it instead (200, created: false) so repeats never duplicate. With defect_id, the open ticket for that defect is the one, whichever case raised it: one defect failing nine cases is one ticket. If the case has a closed ticket, that ticket is reopened (200, reopened: true) rather than a -2 opened. New tickets go to the next fix sprint. kind: defect (DEV-) or test_mismatch (MM-).',
      curl: `curl -X POST "${appUrl}/api/tickets" \\
  ${auth} \\
  -H "Content-Type: application/json" \\
  -d '{ "tc_id": "TC_71", "defect_id": "DEF-12", "build": "b39a5eab1", "run_id": "codebuild-1234",
        "error": "Expected error text not shown", "url": "https://reports.example/1234#TC_71" }'`,
    },
    {
      title: 'Raise a ticket without a test case',
      what: 'Leave out tc_id and send a title; zone and page (as in /api/cases) put it on a page and route it to the fix sprint for that page. Keyed DEV-<n>; severity defaults to Medium. A defect_id with an open ticket adds to that one instead. With a personal token (Acts as a person), the ticket is raised by that person.',
      curl: `curl -X POST "${appUrl}/api/tickets" \
  ${auth} \
  -H "Content-Type: application/json" \
  -d '{ "title": "Save does nothing on Admin settings", "zone": "Engine", "page": "Admin",
        "severity": "High", "description": "Steps: ...", "build": "26.111.4" }'`,
    },
    {
      title: 'One ticket',
      what: 'With its history of moves and its comments.',
      curl: `curl "${appUrl}/api/tickets/DEV-71" \\
  ${auth}`,
    },
    {
      title: 'Comment',
      what: 'Shown on the ticket as a comment by CI, or by the person a personal token acts as.',
      curl: `curl -X POST "${appUrl}/api/tickets/DEV-71/comments" \\
  ${auth} \\
  -H "Content-Type: application/json" \\
  -d '{ "body": "Logs: https://reports.example/1234" }'`,
    },
    {
      title: 'Automated retest',
      what: 'Only for a ticket ready for retest: passed closes it, failed reopens it (409 otherwise). The build goes on the ticket.',
      curl: `curl -X POST "${appUrl}/api/tickets/DEV-71/retest" \\
  ${auth} \\
  -H "Content-Type: application/json" \\
  -d '{ "result": "passed", "build": "b39a5eab2" }'`,
    },
    {
      title: 'Test cases',
      what: 'In place of the workbook download, with each case\'s scenario_id and requirement_id. Filters: tc_id, scenario_id, requirement_id, zone, page, updated_since (new cases and edits), limit (max 1000), offset. Oldest change first; page with offset until you have total.',
      curl: `curl "${appUrl}/api/cases?updated_since=2026-10-28T00:00:00Z&limit=1000" \\
  ${auth}`,
    },
    {
      title: 'Set automation state',
      what: 'Runner tokens only; a case\'s text stays with the testers. automation_status: not_automated, in_progress, automated or blocked. Blocked cases say why with automation_block (needs_write, needs_server, needs_account, needs_mailbox, needs_text, control_gone, screen_hold, other) and automation_block_ticket (a ticket key). "Not automatable" is proposed, not set: automation_proposed: "not_automatable" with automation_proposed_reason, and a lead approves it on Test cases > Automation. Send revision (or an If-Match header) to change a case only if no one has changed its text since; otherwise the answer is 409. PATCH /api/cases with { cases: [{ tc_id, ... }] } does up to 500 at once. ?dry_run=true on any write says what would change. /api/cases also returns needs_detail (the Expected result is a placeholder) and filters on needs_detail=false to leave those cases out of the backlog.',
      curl: `curl -X PATCH "${appUrl}/api/cases/TC_71" \\
  ${auth} \\
  -H "Content-Type: application/json" \\
  -d '{ "revision": 3, "automation_status": "blocked", "automation_block": "needs_server", "automation_note": "needs an MSSQL server" }'`,
    },
    {
      title: 'Asks: needs, questions and decisions',
      what: 'What a person must do before the runner can go on. File a need once per need_key (e.g. server.mssql) with the cases waiting on it; asking again adds cases to the open one. store is where the secret was put, never the secret. New asks go to the writer of their cases\' pages unless an owner is given; owners are notified and see it under Asks. An ask is open (the owner’s move), answered (the owner picked an outcome: edited, the case text was fixed; deferred; retired; manual, tested by hand only; access, a login, server or mailbox was set up; replied; or duplicate, which closes it at once), or closed. Whoever raised it closes an answered ask (state: closed) once satisfied, or sends it back (state: open, with comment saying why). An open or answered ask closes by itself once every case on it has passed since it was raised and no ticket on them is open (an open one gets outcome passed; closed_note says so). status says suite while it waits on a change to the suite. The change feed says when one is answered, closed or sent back. GET /api/asks filters by kind, state, owner, need_key and case; PATCH /api/asks/{key} answers or changes one.',
      curl: `curl -X POST "${appUrl}/api/asks" \\
  ${auth} \\
  -H "Content-Type: application/json" \\
  -d '{ "kind": "need", "need_key": "server.mssql", "title": "An MSSQL server for the Data Importer cases", "owner": "Parikshit", "due_on": "2026-11-14", "cases": ["TC_71", "TC_72"] }'`,
    },
    {
      title: 'Where we stand: what works and the gaps',
      what: 'For each zone and each page in the release, one line on what works well and one on the gaps, as on Sprints › Where we stand. GET /api/notes lists them (filters: zone, page, owner, written=true|false) with each page\'s case results. PATCH /api/notes writes up to 200 at once: leave out page for the zone\'s own line; leave out working or gaps to keep it; an empty string clears it. Lines are credited to the token\'s person.',
      curl: `curl -X PATCH "${appUrl}/api/notes" \\
  ${auth} \\
  -H "Content-Type: application/json" \\
  -d '{ "notes": [{ "zone": "Data Hub", "working": "Screens, Grid and Tile hold up on the India engine", "gaps": "Actions: variables missing on a new engine" }, { "zone": "Data Hub", "page": "Grid", "working": "Sort, filter and export all pass", "gaps": "Large grids are slow" }] }'`,
    },
    {
      title: 'Change feed',
      what: 'For a runner that takes no incoming calls: poll with the cursor from the last call. Events: case.text_changed, case.automation_changed, case.block_changed, case.created, ticket.created, ticket.state_changed, need|question|decision.answered (with its outcome), .closed, .reopened (sent back), .created and .suite_change, pr.opened, pr.merged, pr.closed, screen.hold_changed.',
      curl: `curl "${appUrl}/api/events?since=0&limit=500" \\
  ${auth}`,
    },
    {
      title: 'Pull requests, screen holds, runner, inbox, audit',
      what: 'POST /api/prs { key, url, title, author, state: open | merged | closed, cases } (or PATCH /api/prs/{key}); open ones are listed on Test cases > Automation. Who reviews them is up to the runner; Launchpad does not track it. PUT /api/screens/{zone}/{page} { defect, reason, until } holds a screen until its defect closes; GET /api/screens lists holds. POST /api/runner/heartbeat { state: idle | batching | paused_limit | cluster_down, batch, backlog } and POST /api/runner/events { kind: batch_started | batch_finished | batch_failed }. GET /api/inbox?owner=<name> lists what waits on someone. GET /api/audit lists what each token changed. A passing result on a ticket\'s fixed build, or a later one, closes it when it is ready for retest.',
      curl: `curl -X POST "${appUrl}/api/runner/heartbeat" \\
  ${auth} \\
  -H "Content-Type: application/json" \\
  -d '{ "state": "batching", "batch": "engine-alerts", "backlog": 312 }'`,
    },
    {
      title: 'Results',
      what: 'latest=true gives each case its latest automated and manual result and its mismatch; add mismatch=type_i (automation failed, manual passed), type_ii or any to list just those. Without it, every result, oldest first, filtered by tc_id, kind (auto, manual), result, sprint, run_id, defect_id, updated_since; limit and offset page through.',
      curl: `curl "${appUrl}/api/results?latest=true&updated_since=2026-10-28T00:00:00Z" \\
  ${auth}`,
    },
    {
      title: 'Runs',
      what: 'Each automated run posted to /api/results, newest first: run id, build, posted at, posted by (the token and its maker), sprint and a count of each result. Filters: run_id, build, updated_since, limit, offset.',
      curl: `curl "${appUrl}/api/runs?limit=10" \\
  ${auth}`,
    },
    {
      title: 'Comment on a case',
      what: 'A question or note on a test case, by CI, where the testers read it. @Name (a name from /api/team) notifies that person; the case\'s tester hears of the rest. GET the same path to read them.',
      curl: `curl -X POST "${appUrl}/api/cases/TC_71/comments" \\
  ${auth} \\
  -H "Content-Type: application/json" \\
  -d '{ "body": "@Niten is step 3 still right after the new import screen?" }'`,
    },
    {
      title: 'Files on a case',
      what: 'Datasets, inputs and screenshots the testers keep on a test case, e.g. a MyLO dataset. /api/cases lists the files on each case by name; this gives each file with a download link that works for an hour. Fetch the link as it is, without the token.',
      curl: `curl "${appUrl}/api/cases/TC_71/files" \\
  ${auth}`,
    },
    {
      title: 'Edit a case’s text (cases scope)',
      what: 'PATCH /api/cases/{tc_id} with any of title, preconditions, steps, test_data, expected, priority, and comment (posted on the case with your reason and evidence). Send revision (or If-Match): if the case has changed since, nothing is written and the answer is 409. The change bumps the revision, is recorded in the case history under the token’s person, and works in bulk as PATCH /api/cases { "cases": [ { "tc_id": "TC_71", ... } ] }. Add ?dry_run=true to see it first. Text and automation fields go in separate calls. Only tokens a lead gave the cases scope (Admin, CI tokens, Allow case edits).',
      curl: `curl -X PATCH "${appUrl}/api/cases/TC_71?dry_run=true" \
  ${auth} -H "Content-Type: application/json" \
  -d '{ "expected": "Save is blocked and a message asks for the current password", "revision": 4, "comment": "The message changed in build index-30748bcb (run overnight-20261124)" }'`,
    },
    {
      title: 'Retire, defer or restore a case (cases scope)',
      what: 'PATCH /api/cases/{tc_id} with retired: true, retired_as: retired or deferred, and retired_reason; its open tickets are deferred with it. retired: false restores it.',
      curl: `curl -X PATCH "${appUrl}/api/cases/TC_71" \
  ${auth} -H "Content-Type: application/json" \
  -d '{ "retired": true, "retired_as": "deferred", "retired_reason": "Waits for the new Admin design", "revision": 4 }'`,
    },
    {
      title: 'Add a case (cases scope)',
      what: 'POST /api/cases with zone, page and title, and optionally preconditions, steps, test_data, expected, priority (Medium if left out), test_type, tester (a name), scenario_id and comment. The answer is 201 with the new tc_id. ?dry_run=true shows what would be added.',
      curl: `curl -X POST "${appUrl}/api/cases" \
  ${auth} -H "Content-Type: application/json" \
  -d '{ "zone": "Engine", "page": "Admin", "title": "Verify the Creators list shows the Creator type column", "expected": "Each creator shows Engine Creator or System Admin", "priority": "Medium" }'`,
    },
    {
      title: 'Team',
      what: 'The active team with the exact @Name to mention each person.',
      curl: `curl "${appUrl}/api/team" \\
  ${auth}`,
    },
  ]
  return (
    <section className="card mt-4">
      <header className="border-b border-[var(--line)] px-4 py-2.5">
        <h2 className="text-[14px] font-semibold text-[var(--navy-ink)]">Tickets, cases and results API</h2>
        <p className="text-[12px] text-[var(--muted)]">Same token. Acts with QA&apos;s rights: it can raise, comment and retest, never skip a step of the workflow. On the list calls, since and updated_after work as updated_since; a filter a call does not know is a 400, never ignored.</p>
      </header>
      <div className="divide-y divide-[var(--line)]">
        {calls.map((c) => (
          <div key={c.title}>
            <div className="flex items-start gap-3 px-4 pt-2.5">
              <div className="min-w-0 flex-1">
                <h3 className="text-[13px] font-semibold text-[var(--navy-ink)]">{c.title}</h3>
                <p className="text-[12px] text-[var(--muted)]">{c.what}</p>
              </div>
              <button type="button" className="btn btn-sm" onClick={() => void copy(c.curl, c.title)}>Copy</button>
            </div>
            <pre className="mono mx-4 my-2.5 overflow-x-auto bg-[var(--surface-3)] px-3 py-2 text-[12px] leading-relaxed">{c.curl}</pre>
          </div>
        ))}
      </div>
    </section>
  )
}
