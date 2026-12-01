import { describe, expect, it } from 'vitest'
import { isRlsSyncIdConflict } from './supabase-sync-errors'

describe('isRlsSyncIdConflict', () => {
  it('recognizes both Supabase RLS conflict message variants', () => {
    expect(isRlsSyncIdConflict({
      code: '42501',
      message: 'new row violates row-level security policy (USING expression) for table "areas"',
    })).toBe(true)
    expect(isRlsSyncIdConflict({
      code: '42501',
      message: 'new row violates row-level security policy for table "areas"',
    })).toBe(true)
  })

  it('does not classify unrelated permission errors as sync ID conflicts', () => {
    expect(isRlsSyncIdConflict({ code: '42501', message: 'permission denied for table areas' })).toBe(false)
    expect(isRlsSyncIdConflict({ code: '23505', message: 'new row violates row-level security policy for table areas' })).toBe(false)
    expect(isRlsSyncIdConflict(null)).toBe(false)
  })
})
