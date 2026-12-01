export function isRlsSyncIdConflict(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const details = error as { code?: unknown; message?: unknown }
  if (details.code !== '42501' || typeof details.message !== 'string') return false
  const message = details.message.toLocaleLowerCase()
  return message.includes('(using expression)') ||
    message.includes('new row violates row-level security policy for table')
}
