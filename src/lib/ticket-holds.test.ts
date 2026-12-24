import { describe, expect, it } from 'vitest'
import { passingBreakdown, passingPct, ticketHolds } from './ticket-holds'

const cases = new Map([
  ['a', { area_id: 'p1', result: 'passed' as const }],
  ['b', { area_id: 'p1', result: 'failed' as const }],
  ['c', { area_id: 'p2', result: 'passed' as const }],
])

describe('ticketHolds', () => {
  it('counts a ticket with no test case against its page', () => {
    expect(ticketHolds([{ area_id: 'p1', case_ids: [] }], cases).get('p1')).toEqual({ passing: 0, failing: 0, loose: 1 })
  })
  it('holds back a passing case once, however many tickets it has', () => {
    expect(ticketHolds([{ area_id: 'p1', case_ids: ['a'] }, { area_id: 'p1', case_ids: ['a'] }], cases).get('p1')).toEqual({ passing: 1, failing: 0, loose: 0 })
  })
  it('leaves a failing case to the failed count', () => {
    expect(ticketHolds([{ area_id: 'p1', case_ids: ['b'] }], cases).get('p1')).toEqual({ passing: 0, failing: 1, loose: 0 })
  })
  it('counts a ticket whose only case is retired or on another page', () => {
    const h = ticketHolds([{ area_id: 'p1', case_ids: ['gone'] }, { area_id: 'p1', case_ids: ['c'] }], cases)
    expect(h.get('p1')).toEqual({ passing: 0, failing: 0, loose: 2 })
    expect(h.get('p2')).toEqual({ passing: 1, failing: 0, loose: 0 })
  })
})

describe('passingBreakdown', () => {
  it('adds up to the total', () => {
    expect(passingBreakdown({ passed: 46, failed: 15, not_run: 8, with_ticket: 3, deferred: 0, failed_with_ticket: 9, tickets_without_case: 2 }).split('\n')).toEqual([
      '46 of 72 passing (70 cases + 2 tickets with no case here)', 'Not passing:',
      '• 15 cases failed: 9 with an open or retest ticket, 6 without', '• 8 cases not run yet',
      '• 1 case passed but with a ticket still open or in retest', '• 2 open or retest tickets with no case here',
    ])
  })
  it('is one line when everything passes', () => {
    expect(passingBreakdown({ passed: 4, failed: 0, not_run: 0, with_ticket: 0, deferred: 0, failed_with_ticket: 0, tickets_without_case: 0 })).toBe('4 of 4 passing')
  })
})

describe('passingPct', () => {
  it('never rounds up to 100', () => {
    expect(passingPct(999, 1000)).toBe(99)
    expect(passingPct(44, 44)).toBe(100)
    expect(passingPct(0, 0)).toBeNull()
  })
})
