import { describe, expect, it } from 'vitest'
import { closesOnPass, type RealResults } from './passed-tickets'

const day = (n: number) => `2026-12-${String(n).padStart(2, '0')}T10:00:00.123456+00:00`
const none: RealResults = { tc_id: 'TC_1', auto: null, auto_at: null, manual: null, manual_at: null }
const autoPass = { ...none, auto: 'passed', auto_at: day(12) }
const handPass = { ...none, manual: 'passed', manual_at: day(12) }
const bug = { kind: 'defect', state: 'in_fix' as const, since: day(10) }

describe('closesOnPass', () => {
  it('closes a bug whose case passed since, either way', () => {
    expect(closesOnPass(bug, [autoPass])).toContain('TC_1 passed in automation on 2026-12-12')
    expect(closesOnPass(bug, [handPass])).toContain('by hand')
  })
  it('ignores a pass from before the ticket was raised or last moved', () => {
    expect(closesOnPass({ ...bug, since: day(13) }, [autoPass])).toBeNull()
  })
  it('needs every case to pass', () => {
    expect(closesOnPass(bug, [autoPass, none])).toBeNull()
    expect(closesOnPass(bug, [])).toBeNull()
  })
  it('stays open while a tester or automation still reports a failure', () => {
    expect(closesOnPass(bug, [{ ...autoPass, manual: 'failed', manual_at: day(1) }])).toBeNull()
    expect(closesOnPass(bug, [{ ...handPass, auto: 'known_defect', auto_at: day(1) }])).toBeNull()
  })
  it('needs the automated pass for a test issue', () => {
    expect(closesOnPass({ ...bug, kind: 'test_mismatch' }, [handPass])).toBeNull()
    expect(closesOnPass({ ...bug, kind: 'test_mismatch' }, [autoPass])).not.toBeNull()
  })
  it('leaves an automated pass in retest to the build check, but takes a pass by hand', () => {
    expect(closesOnPass({ ...bug, state: 'ready_for_retest' }, [autoPass])).toBeNull()
    expect(closesOnPass({ ...bug, state: 'ready_for_retest' }, [handPass])).not.toBeNull()
  })
  it('never closes planned work', () => {
    expect(closesOnPass({ ...bug, kind: 'task' }, [autoPass])).toBeNull()
  })
})
