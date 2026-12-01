import { describe, expect, it } from 'vitest'
import { isEquipmentAssetTagConflict, isRlsSyncIdConflict } from './supabase-sync-errors'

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

describe('isEquipmentAssetTagConflict', () => {
  it('recognizes the shared workspace asset-tag unique constraint', () => {
    expect(isEquipmentAssetTagConflict({
      code: '23505',
      message: 'duplicate key value violates unique constraint "equipment_workspace_asset_tag_unique"',
    })).toBe(true)
  })

  it('does not classify other database errors as asset-tag conflicts', () => {
    expect(isEquipmentAssetTagConflict({
      code: '23505',
      message: 'duplicate key value violates unique constraint "people_workspace_email_unique"',
    })).toBe(false)
    expect(isEquipmentAssetTagConflict({
      code: '42501',
      message: 'new row violates row-level security policy for table "equipment"',
    })).toBe(false)
  })
})
