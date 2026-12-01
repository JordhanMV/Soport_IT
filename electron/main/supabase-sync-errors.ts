export function isRlsSyncIdConflict(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const details = error as { code?: unknown; message?: unknown }
  if (details.code !== '42501' || typeof details.message !== 'string') return false
  const message = details.message.toLocaleLowerCase()
  return message.includes('(using expression)') ||
    message.includes('new row violates row-level security policy for table')
}

export function isEquipmentAssetTagConflict(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const details = error as { code?: unknown; message?: unknown; details?: unknown; constraint?: unknown }
  if (details.code !== '23505') return false
  const message = [details.message, details.details, details.constraint]
    .filter((part): part is string => typeof part === 'string')
    .join(' ')
    .toLocaleLowerCase()
  return message.includes('equipment_workspace_asset_tag_unique')
}
