import { describe, expect, it } from 'vitest'
import { equipmentSyncChanges } from './equipment-sync-identity'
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

describe('equipmentSyncChanges', () => {
  it('returns only fields that differ, preserving matching remote fields', () => {
    expect(equipmentSyncChanges({
      assetTag: 'TLM-POS',
      personSyncId: 'person-1',
      deviceType: 'Laptop',
      laptopBrand: 'HP',
      ipAddress: '192.168.1.12',
      processor: 'Intel Core i5',
      memoryGb: 16,
      graphicsCard: '',
      diskCapacityGb: 932,
      diskType: 'SSD',
      operatingSystem: 'Windows 11',
      maintenanceDone: true,
      lastMaintenanceDate: '2025-02-01',
      status: 'Operativo',
      notes: '',
    }, {
      asset_tag: 'tlm-pos',
      person_id: 'person-1',
      device_type: 'Laptop',
      laptop_brand: 'HP',
      ip_address: '192.168.1.12',
      processor: 'Intel Core i5',
      memory_gb: 12,
      graphics_card: null,
      disk_capacity_gb: 932,
      disk_type: 'SSD',
      operating_system: 'Windows 11',
      maintenance_done: false,
      last_maintenance_date: null,
      status: 'Operativo',
      notes: null,
    })).toEqual({
      memory_gb: 16,
      maintenance_done: true,
      last_maintenance_date: '2025-02-01',
    })
  })

  it('treats empty values and case-only asset-tag changes as unchanged', () => {
    expect(equipmentSyncChanges({ assetTag: 'tlm-pos', notes: '', maintenanceDone: 0 }, {
      asset_tag: 'TLM-POS', notes: null, maintenance_done: false,
    })).toEqual({})
  })
})
