type SyncRecord = Record<string, unknown>

export function personIdentityKey(record: SyncRecord): string {
  const name = normalizeText(record.name)
  if (!name) return ''
  const email = normalizeText(record.email)
  const phone = String(record.phone ?? '').replace(/\D/g, '')
  const areaId = String(record.areaSyncId ?? record.area_id ?? '')
  return JSON.stringify([name, email, phone, areaId])
}

function normalizeText(value: unknown): string {
  return String(value ?? '').trim().toLocaleLowerCase()
}
