type SyncRecord = Record<string, unknown>

const equipmentFields: [string, string][] = [
  ['assetTag', 'asset_tag'],
  ['personSyncId', 'person_id'],
  ['deviceType', 'device_type'],
  ['laptopBrand', 'laptop_brand'],
  ['serialNumber', 'serial_number'],
  ['purchaseDate', 'purchase_date'],
  ['supplier', 'supplier'],
  ['purchasePrice', 'purchase_price'],
  ['warrantyExpiryDate', 'warranty_expiry_date'],
  ['ipAddress', 'ip_address'],
  ['processor', 'processor'],
  ['memoryGb', 'memory_gb'],
  ['graphicsCard', 'graphics_card'],
  ['diskCapacityGb', 'disk_capacity_gb'],
  ['diskType', 'disk_type'],
  ['operatingSystem', 'operating_system'],
  ['maintenanceDone', 'maintenance_done'],
  ['lastMaintenanceDate', 'last_maintenance_date'],
  ['status', 'status'],
  ['notes', 'notes'],
]

export function equipmentSyncChanges(local: SyncRecord, remote: SyncRecord): SyncRecord {
  const changes: SyncRecord = {}
  for (const [localField, remoteField] of equipmentFields) {
    const localValue = localField === 'maintenanceDone'
      ? Boolean(local[localField])
      : normalizeValue(local[localField])
    const remoteValue = localField === 'maintenanceDone'
      ? Boolean(remote[remoteField])
      : normalizeValue(remote[remoteField])
    if (localField === 'assetTag') {
      if (normalizeAssetTag(localValue) !== normalizeAssetTag(remoteValue)) changes[remoteField] = local[localField]
    } else if (localValue !== remoteValue) {
      changes[remoteField] = localField === 'maintenanceDone' ? Boolean(local[localField]) : local[localField]
    }
  }
  return changes
}

function normalizeAssetTag(value: unknown): string {
  return String(value ?? '').trim().toLocaleLowerCase()
}

function normalizeValue(value: unknown): unknown {
  return value === undefined || value === null || value === '' ? null : value
}
