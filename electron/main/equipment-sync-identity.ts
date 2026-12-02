type SyncRecord = Record<string, unknown>

const equipmentFields: [string, string][] = [
  ['personSyncId', 'person_id'],
  ['deviceType', 'device_type'],
  ['laptopBrand', 'laptop_brand'],
  ['ipAddress', 'ip_address'],
  ['processor', 'processor'],
  ['memoryGb', 'memory_gb'],
  ['graphicsCard', 'graphics_card'],
  ['diskCapacityGb', 'disk_capacity_gb'],
  ['diskType', 'disk_type'],
  ['operatingSystem', 'operating_system'],
  ['lastMaintenanceDate', 'last_maintenance_date'],
  ['status', 'status'],
  ['notes', 'notes'],
]

export function areEquipmentRecordsIdentical(local: SyncRecord, remote: SyncRecord): boolean {
  if (normalizeAssetTag(local.assetTag) !== normalizeAssetTag(remote.asset_tag)) return false
  if (Boolean(local.maintenanceDone) !== Boolean(remote.maintenance_done)) return false
  return equipmentFields.every(([localField, remoteField]) =>
    normalizeValue(local[localField]) === normalizeValue(remote[remoteField]))
}

function normalizeAssetTag(value: unknown): string {
  return String(value ?? '').trim().toLocaleLowerCase()
}

function normalizeValue(value: unknown): unknown {
  return value === undefined || value === null || value === '' ? null : value
}
