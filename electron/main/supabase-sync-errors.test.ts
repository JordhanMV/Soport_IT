import { describe, expect, it } from 'vitest'
import { areEquipmentRecordsIdentical } from './equipment-sync-identity'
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

describe('areEquipmentRecordsIdentical', () => {
  const localEquipment = {
    assetTag: 'TLM-POS',
    personSyncId: 'person-1',
    deviceType: 'Laptop',
    laptopBrand: 'HP',
    ipAddress: '192.168.1.12',
    processor: 'Intel Core i5',
    memoryGb: 12,
    graphicsCard: '',
    diskCapacityGb: 932,
    diskType: 'SSD',
    operatingSystem: 'Windows 11',
    maintenanceDone: false,
    lastMaintenanceDate: null,
    status: 'Operativo',
    notes: '',
  }

  it('matches records with the same tag and all equipment data', () => {
    expect(areEquipmentRecordsIdentical(localEquipment, {
      asset_tag: 'tlm-pos',
      person_id: 'person-1',
      device_type: 'Laptop',
      laptop_brand: 'HP',
      ip_address: '192.168.1.12',
      processor: 'Intel Core i5',
      memory_gb: 12,
      graphics_card: '',
      disk_capacity_gb: 932,
      disk_type: 'SSD',
      operating_system: 'Windows 11',
      maintenance_done: false,
      last_maintenance_date: null,
      status: 'Operativo',
      notes: '',
    })).toBe(true)
  })

  it('does not match records with different equipment data', () => {
    expect(areEquipmentRecordsIdentical(localEquipment, {
      asset_tag: 'TLM-POS',
      person_id: 'person-1',
      device_type: 'Laptop',
      laptop_brand: 'HP',
      ip_address: '192.168.1.12',
      processor: 'Intel Core i5',
      memory_gb: 12,
      graphics_card: '',
      disk_capacity_gb: 932,
      disk_type: 'SSD',
      operating_system: 'Windows 11',
      maintenance_done: false,
      last_maintenance_date: null,
      status: 'Operativo',
      notes: 'Different notes',
    })).toBe(false)
  })
})
