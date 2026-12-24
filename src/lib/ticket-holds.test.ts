import { describe, expect, it } from 'vitest'
import { passingPct, ticketHolds } from './ticket-holds'

const cases = new Map([
  ['a', { area_id: 'p1', passing: true }],
  ['b', { area_id: 'p1', passing: false }],
  ['c', { area_id: 'p2', passing: true }],
])

describe('ticketHolds', () => {
  it('counts a ticket with no test case against its page', () => {
    expect(ticketHolds([{ area_id: 'p1', case_ids: [] }], cases).get('p1')).toEqual({ passing: 0, loose: 1 })
  })
  it('holds back a passing case once, however many tickets it has', () => {
    expect(ticketHolds([{ area_id: 'p1', case_ids: ['a'] }, { area_id: 'p1', case_ids: ['a'] }], cases).get('p1')).toEqual({ passing: 1, loose: 0 })
  })
  it('leaves a failing case to the failed count', () => {
    expect(ticketHolds([{ area_id: 'p1', case_ids: ['b'] }], cases).get('p1')).toBeUndefined()
  })
  it('counts a ticket whose only case is retired or on another page', () => {
    const h = ticketHolds([{ area_id: 'p1', case_ids: ['gone'] }, { area_id: 'p1', case_ids: ['c'] }], cases)
    expect(h.get('p1')).toEqual({ passing: 0, loose: 2 })
    expect(h.get('p2')).toEqual({ passing: 1, loose: 0 })
  })
})

describe('passingPct', () => {
  it('never rounds up to 100', () => {
    expect(passingPct(999, 1000)).toBe(99)
    expect(passingPct(44, 44)).toBe(100)
    expect(passingPct(0, 0)).toBeNull()
  })
})
