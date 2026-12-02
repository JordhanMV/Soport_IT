import { app, ipcMain, safeStorage } from 'electron'
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { SqliteInventoryRepository } from '../../database/repository/sqlite-inventory-repository'
import type { SupabaseAccount, SupabaseAccountsResult, SyncStatus } from '../../src/shared/types'
import { areEquipmentRecordsIdentical } from './equipment-sync-identity'
import { isEquipmentAssetTagConflict, isRlsSyncIdConflict } from './supabase-sync-errors'

const supabaseUrl = process.env.VITE_SUPABASE_URL || 'https://khgqpszngxllwizwzncv.supabase.co'
const publishableKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_r2vL2edYpRsaHC0BrBEaBg_LiPOSbcm'

export function registerSupabaseHandlers(repository: SqliteInventoryRepository): void {
  let status: SyncStatus = { state: 'idle' }
  let client: SupabaseClient | null = null

  if (supabaseUrl && publishableKey) {
    client = createClient(supabaseUrl, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    })
  }

  const sessionPath = join(app.getPath('userData'), 'supabase-session.enc')

  function publish(next: SyncStatus): SyncStatus {
    status = next
    return status
  }

  async function callInviteFunction(requestBody: Record<string, string>) {
    if (!client) throw new Error('Falta configurar la conexión con Supabase.')
    const session = restoreSession()
    if (!session) throw new Error('Inicia sesión para administrar las cuentas.')
    const { error: sessionError } = await client.auth.setSession(session)
    if (sessionError) throw sessionError
    const { data: userData, error: userError } = await client.auth.getUser()
    if (userError || !userData.user) throw userError ?? new Error('La sesión ya no es válida.')
    const { error: workspaceError } = await client.rpc('ensure_user_workspace')
    if (workspaceError) throw workspaceError
    const role = await resolveWorkspaceRole(client)
    if (role !== 'admin') throw new Error('Solo un administrador puede administrar las cuentas.')
    const { data: sessionData } = await client.auth.getSession()
    const accessToken = sessionData.session?.access_token
    if (!accessToken) throw new Error('No se pudo recuperar el token de sesión.')
    const response = await fetch(`${supabaseUrl}/functions/v1/invite-member`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: publishableKey!,
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify(requestBody),
    })
    const responseText = await response.text()
    let payload: Record<string, unknown> | null = null
    try {
      const parsed: unknown = JSON.parse(responseText)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) payload = parsed as Record<string, unknown>
    } catch { /* Preserve non-JSON function errors below. */ }
    if (!response.ok) {
      throw new Error(String(payload?.message || payload?.error || responseText || `La solicitud falló (${response.status}).`))
    }
    if (!payload) throw new Error('La función de invitaciones devolvió una respuesta no válida.')
    return { email: userData.user.email ?? undefined, role, payload }
  }

  ipcMain.handle('supabase:status', () => status)

  ipcMain.handle('supabase:sign-in', async (_event, email: string, password: string) => {
    if (!client) return publish({ state: 'error', message: 'Falta configurar la conexión con Supabase.' })
    const result = await client.auth.signInWithPassword({ email, password })
    if (result.error) return publish({ state: 'error', message: result.error.message })
    if (!result.data.session) return publish({ state: 'error', message: 'No se pudo iniciar la sesión.' })
    persistSession(result.data.session.access_token, result.data.session.refresh_token)
    const role = await resolveWorkspaceRole(client)
    return publish({ state: 'signed-in', email: result.data.user?.email ?? email, role })
  })

  ipcMain.handle('supabase:sign-up', async (_event, email: string, password: string) => {
    if (!client) return publish({ state: 'error', message: 'Falta configurar la conexión con Supabase.' })
    const result = await client.auth.signUp({ email, password })
    if (result.error) return publish({ state: 'error', message: result.error.message })
    if (!result.data.session) return publish({
      state: 'signed-out',
      message: 'Cuenta creada. Confirma el correo y después inicia sesión.',
    })
    persistSession(result.data.session.access_token, result.data.session.refresh_token)
    const role = await resolveWorkspaceRole(client)
    return publish({ state: 'signed-in', email: result.data.user?.email ?? email, role })
  })

  ipcMain.handle('supabase:sign-out', async () => {
    if (client) await client.auth.signOut()
    if (existsSync(sessionPath)) unlinkSync(sessionPath)
    return publish({ state: 'signed-out' })
  })

  ipcMain.handle('supabase:invite-member', async (_event, email: string) => {
    try {
      const result = await callInviteFunction({ email: email.trim() })
      return publish({
        state: 'signed-in',
        email: result.email,
        role: result.role,
        message: typeof result.payload.message === 'string' ? result.payload.message : `Invitación procesada para ${email}.`,
      })
    } catch (error) {
      return publish({ state: 'error', email: status.email, role: status.role, message: describeError(error) })
    }
  })

  ipcMain.handle('supabase:list-accounts', async (): Promise<SupabaseAccountsResult> => {
    try {
      const result = await callInviteFunction({ action: 'list-accounts' })
      return { state: 'success', accounts: parseSupabaseAccounts(result.payload.accounts) }
    } catch (error) {
      return { state: 'error', message: describeError(error) }
    }
  })

  ipcMain.handle('supabase:sync', async () => {
    if (!client) return publish({ state: 'error', message: 'Falta configurar la conexión con Supabase.' })
    const session = restoreSession()
    if (!session) return publish({ state: 'signed-out', message: 'Inicia sesión para sincronizar.' })
    const { error: sessionError } = await client.auth.setSession(session)
    if (sessionError) return publish({ state: 'error', message: sessionError.message })
    const result = await synchronize(client, repository)
    if (result.state === 'error') {
      const { data } = await client.auth.getUser()
      return publish({ ...result, email: data.user?.email ?? undefined })
    }
    return publish(result)
  })

  restoreOnStart()

  async function restoreOnStart(): Promise<void> {
    const session = restoreSession()
    if (!client || !session) {
      status = { state: 'signed-out' }
      return
    }
    const { data, error } = await client.auth.setSession(session)
    if (error) {
      status = { state: 'signed-out', message: error.message }
      return
    }
    try {
      const role = await resolveWorkspaceRole(client)
      status = { state: 'signed-in', email: data.user?.email ?? undefined, role }
    } catch (reason) {
      status = { state: 'error', email: data.user?.email ?? undefined, message: describeError(reason) }
    }
  }

  function persistSession(accessToken: string, refreshToken: string): void {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('El cifrado seguro no está disponible.')
    const encrypted = safeStorage.encryptString(JSON.stringify({ accessToken, refreshToken }))
    writeFileSync(sessionPath, encrypted)
  }

  function restoreSession(): { access_token: string; refresh_token: string } | null {
    if (!existsSync(sessionPath) || !safeStorage.isEncryptionAvailable()) return null
    try {
      const value = JSON.parse(safeStorage.decryptString(readFileSync(sessionPath)).toString()) as {
        accessToken: string
        refreshToken: string
      }
      return { access_token: value.accessToken, refresh_token: value.refreshToken }
    } catch {
      return null
    }
  }
}

async function synchronize(client: SupabaseClient, repository: SqliteInventoryRepository): Promise<SyncStatus> {
  const snapshot = repository.syncSnapshot()
  const { data: userData, error: userError } = await client.auth.getUser()
  if (userError || !userData.user) return { state: 'signed-out', message: 'La sesión ya no es válida.' }
  const ownerId = userData.user.id
  let role: 'admin' | 'editor' | undefined

  try {
    const { data: workspaceId, error: workspaceError } = await client.rpc('ensure_user_workspace')
    if (workspaceError) throw new Error(`No se pudo encontrar el espacio de trabajo: ${describeError(workspaceError)}`)
    if (typeof workspaceId !== 'string') throw new Error('No se pudo identificar el espacio de trabajo compartido.')
    role = await resolveWorkspaceRole(client, workspaceId)

    await processDeletes(client, repository)
    await pushTable(client, 'areas', workspaceId, 'areas', snapshot.areas, 'name', (row) => ({
      id: String(row.syncId), owner_id: ownerId, workspace_id: workspaceId, name: row.name,
      created_at: row.createdAt, updated_at: row.syncUpdatedAt, deleted_at: null,
    }), snapshot, repository)
    await pushTable(client, 'people', workspaceId, 'people', snapshot.people, null, (row) => ({
      id: String(row.syncId), owner_id: ownerId, workspace_id: workspaceId, name: row.name, email: row.email,
      phone: row.phone, area_id: row.areaSyncId || null, status: row.status,
      created_at: row.createdAt, updated_at: row.syncUpdatedAt, deleted_at: null,
    }), snapshot, repository)
    await pushTable(client, 'equipment', workspaceId, 'equipment', snapshot.equipment, 'asset_tag', (row) => ({
      id: String(row.syncId), owner_id: ownerId, workspace_id: workspaceId, asset_tag: row.assetTag, person_id: row.personSyncId || null,
      device_type: row.deviceType, laptop_brand: row.laptopBrand, ip_address: row.ipAddress, processor: row.processor,
      memory_gb: row.memoryGb, graphics_card: row.graphicsCard, disk_capacity_gb: row.diskCapacityGb,
      disk_type: row.diskType, operating_system: row.operatingSystem,
      maintenance_done: Boolean(row.maintenanceDone), last_maintenance_date: row.lastMaintenanceDate,
      status: row.status, notes: row.notes, created_at: row.createdAt,
      updated_at: row.syncUpdatedAt, deleted_at: null,
    }), snapshot, repository)
    await pushTable(client, 'components', workspaceId, 'components', snapshot.components, null, (row) => ({
      id: String(row.syncId), owner_id: ownerId, workspace_id: workspaceId, name: row.name, category: row.category,
      brand: row.brand, model: row.model, serial_number: row.serialNumber,
      equipment_id: row.equipmentSyncId || null, created_at: row.createdAt,
      updated_at: row.syncUpdatedAt, deleted_at: null,
    }), snapshot, repository)
    await pushTable(client, 'pending_notes', workspaceId, 'pendingNotes', snapshot.pendingNotes, null, (row) => ({
      id: String(row.syncId), owner_id: ownerId, workspace_id: workspaceId, title: row.title, content: row.content,
      completed: Boolean(row.completed), created_at: row.createdAt,
      updated_at: row.syncUpdatedAt, deleted_at: null,
    }), snapshot, repository)

    await pullTable(client, 'areas', workspaceId, snapshot.areas, 'areas', repository)
    await pullTable(client, 'people', workspaceId, snapshot.people, 'people', repository)
    await pullTable(client, 'equipment', workspaceId, snapshot.equipment, 'equipment', repository)
    await pullTable(client, 'components', workspaceId, snapshot.components, 'components', repository)
    await pullTable(client, 'pending_notes', workspaceId, snapshot.pendingNotes, 'pendingNotes', repository)

    return { state: 'synced', email: userData.user.email ?? undefined, role, synchronizedAt: new Date().toISOString() }
  } catch (error) {
    return { state: 'error', email: userData.user.email ?? undefined, role, message: describeError(error) }
  }
}

async function resolveWorkspaceRole(client: SupabaseClient, workspaceId?: string): Promise<'admin' | 'editor'> {
  const { data: userData, error: userError } = await client.auth.getUser()
  if (userError || !userData.user) throw userError ?? new Error('La sesión ya no es válida.')
  let selectedWorkspaceId = workspaceId
  if (!selectedWorkspaceId) {
    const { data, error } = await client.rpc('ensure_user_workspace')
    if (error) throw error
    if (typeof data !== 'string') throw new Error('No se pudo identificar el espacio de trabajo.')
    selectedWorkspaceId = data
  }
  const { data, error } = await client.from('workspace_members').select('role')
    .eq('workspace_id', selectedWorkspaceId).eq('user_id', userData.user.id).maybeSingle()
  if (error) throw error
  if (!data || (data.role !== 'admin' && data.role !== 'editor')) throw new Error('No tienes acceso al espacio de trabajo compartido.')
  return data.role
}

async function processDeletes(client: SupabaseClient, repository: SqliteInventoryRepository): Promise<void> {
  const queue = repository.syncQueue()
  if (!queue.length) return
  const cleared: number[] = []
  for (const item of queue) {
    const table = item.entityType === 'pending_notes' ? 'pending_notes' : item.entityType
    const { error } = await client.from(table).update({ deleted_at: new Date().toISOString() }).eq('id', item.syncId)
    if (error) throw new Error(`No se pudo sincronizar la eliminación en ${table}: ${describeError(error)}`)
    cleared.push(item.id)
  }
  repository.clearSyncQueue(cleared)
}

type SyncRow = Record<string, unknown>
type RemoteSyncRow = SyncRow & { id: string; updated_at: string; deleted_at: string | null }

async function pushTable(
  client: SupabaseClient,
  table: string,
  workspaceId: string,
  entityType: 'areas' | 'people' | 'equipment' | 'components' | 'pendingNotes',
  rows: SyncRow[],
  naturalKey: 'name' | 'asset_tag' | null,
  map: (row: SyncRow) => SyncRow,
  snapshot: ReturnType<SqliteInventoryRepository['syncSnapshot']>,
  repository: SqliteInventoryRepository,
): Promise<void> {
  const columns = entityType === 'equipment'
    ? 'id,updated_at,deleted_at,asset_tag,person_id,device_type,laptop_brand,ip_address,processor,memory_gb,graphics_card,disk_capacity_gb,disk_type,operating_system,maintenance_done,last_maintenance_date,status,notes'
    : naturalKey ? `id,updated_at,deleted_at,${naturalKey}` : 'id,updated_at,deleted_at'
  const { data, error: fetchError } = await client.from(table).select(columns).eq('workspace_id', workspaceId)
  if (fetchError) throw new Error(`No se pudieron consultar ${table}: ${describeError(fetchError)}`)
  const remoteRows = parseRemoteRows(data)
  const remote = new Map((remoteRows ?? []).map((row) => [row.id, row]))
  const adoptedRemoteIds = new Set<string>()
  if (naturalKey) {
    const keys = new Map(remoteRows.filter((row) => !row.deleted_at).map((row) => [normalizeKey(row[naturalKey]), row]))
    if (entityType === 'areas' && naturalKey === 'name') {
      for (const row of rows) {
        if (row.syncDeleted || remote.has(String(row.syncId))) continue
        const existing = keys.get(normalizeKey(row.name))
        if (!existing || existing.id === String(row.syncId)) continue

        const previousId = String(row.syncId)
        repository.adoptRemoteAreaSyncId(previousId, existing.id)
        row.syncId = existing.id
        row.name = existing.name
        row.syncUpdatedAt = existing.updated_at
        updateSnapshotReferences(snapshot, 'areas', previousId, existing.id)
        repository.mergeRemote('areas', [existing])
        adoptedRemoteIds.add(existing.id)
      }
    }
    if (entityType === 'equipment' && naturalKey === 'asset_tag') {
      for (const row of rows) {
        if (row.syncDeleted || remote.has(String(row.syncId))) continue
        const existing = keys.get(normalizeKey(row.assetTag))
        if (!existing || existing.id === String(row.syncId) || !areEquipmentRecordsIdentical(row, existing)) continue

        const previousId = String(row.syncId)
        repository.adoptRemoteEquipmentSyncId(previousId, existing.id, existing.updated_at)
        row.syncId = existing.id
        row.syncUpdatedAt = existing.updated_at
        updateSnapshotReferences(snapshot, 'equipment', previousId, existing.id)
        adoptedRemoteIds.add(existing.id)
      }
    }
    const conflict = rows.find((row) => {
      if (row.syncDeleted || remote.has(String(row.syncId))) return false
      const existing = keys.get(normalizeKey(row[naturalKey]))
      return existing && existing.id !== String(row.syncId)
    })
    if (conflict) {
      if (entityType === 'equipment') {
        throw new Error(`Conflicto en equipment: el código "${String(conflict.assetTag)}" ya existe en el espacio compartido, pero los datos no coinciden. No se sobrescribió ninguno de los registros.`)
      }
      throw new Error(`Conflicto en ${table}: "${String(conflict[naturalKey])}" ya existe en el espacio compartido. Renombra o resuelve el registro duplicado y vuelve a sincronizar.`)
    }
  }
  const toPush = rows.filter((row) => !row.syncDeleted && !adoptedRemoteIds.has(String(row.syncId)) && (!remote.has(String(row.syncId)) ||
    Date.parse(String(row.syncUpdatedAt)) >= Date.parse(String(remote.get(String(row.syncId))?.updated_at ?? 0))))
  if (!toPush.length) return
  const { error } = await client.from(table).upsert(toPush.map(map), { onConflict: 'id' })
  if (!error) return
  const initialRlsConflict = isRlsSyncIdConflict(error)
  const initialAssetTagConflict = entityType === 'equipment' && isEquipmentAssetTagConflict(error)
  if (!initialRlsConflict && !initialAssetTagConflict) {
    throw new Error(`No se pudieron guardar datos en ${table}: ${describeError(error)}`)
  }
  let membershipVerified = false
  if (initialRlsConflict) {
    await assertWorkspaceMembership(client, workspaceId, table)
    membershipVerified = true
  }

  for (const row of toPush) {
    const result = await client.from(table).upsert([map(row)], { onConflict: 'id' })
    if (!result.error) continue
    if (entityType === 'equipment' && isEquipmentAssetTagConflict(result.error)) {
      throw equipmentAssetTagConflict(row)
    }
    if (!isRlsSyncIdConflict(result.error)) {
      throw new Error(`No se pudo guardar un registro en ${table}: ${describeError(result.error)}`)
    }
    if (!membershipVerified) {
      await assertWorkspaceMembership(client, workspaceId, table)
      membershipVerified = true
    }

    const previousId = String(row.syncId)
    const replacementId = repository.regenerateSyncId(entityType, previousId)
    row.syncId = replacementId
    updateSnapshotReferences(snapshot, entityType, previousId, replacementId)
    const retry = await client.from(table).upsert([map(row)], { onConflict: 'id' })
    if (retry.error) {
      if (entityType === 'equipment' && isEquipmentAssetTagConflict(retry.error)) {
        throw equipmentAssetTagConflict(row)
      }
      throw new Error(`No se pudo guardar el registro de ${table} tras renovar su identificador local: ${describeError(retry.error)}`)
    }
  }
}

async function assertWorkspaceMembership(client: SupabaseClient, workspaceId: string, table: string): Promise<void> {
  const { data: isMember, error } = await client.rpc('is_workspace_member', { target_workspace: workspaceId })
  if (error) {
    throw new Error(`No se pudo confirmar la pertenencia al espacio de trabajo: ${describeError(error)}`)
  }
  if (isMember !== true) {
    throw new Error(`Supabase rechazó guardar datos en ${table}: la cuenta actual no pertenece al espacio de trabajo seleccionado.`)
  }
}

function equipmentAssetTagConflict(row: SyncRow): Error {
  return new Error(
    `Conflicto en equipment: el código "${String(row.assetTag)}" ya existe en el espacio compartido. Verifica si es el mismo equipo antes de cambiarlo.`,
  )
}

function updateSnapshotReferences(
  snapshot: ReturnType<SqliteInventoryRepository['syncSnapshot']>,
  entityType: 'areas' | 'people' | 'equipment' | 'components' | 'pendingNotes',
  previousId: string,
  replacementId: string,
): void {
  const rows = entityType === 'areas'
    ? snapshot.people
    : entityType === 'people'
      ? snapshot.equipment
      : entityType === 'equipment'
        ? snapshot.components
        : []
  const referenceColumn = entityType === 'areas'
    ? 'areaSyncId'
    : entityType === 'people'
      ? 'personSyncId'
      : 'equipmentSyncId'
  for (const row of rows) {
    if (row[referenceColumn] === previousId) row[referenceColumn] = replacementId
  }
}

async function pullTable(
  client: SupabaseClient,
  table: string,
  workspaceId: string,
  localRows: SyncRow[],
  entityType: 'areas' | 'people' | 'equipment' | 'components' | 'pendingNotes',
  repository: SqliteInventoryRepository,
): Promise<void> {
  const { data, error } = await client.from(table).select('*').eq('workspace_id', workspaceId)
  if (error) throw new Error(`No se pudieron descargar datos de ${table}: ${describeError(error)}`)
  const remoteRows = parseRemoteRows(data)
  const local = new Map(localRows.map((row) => [String(row.syncId), String(row.syncUpdatedAt)]))
  const newer = (remoteRows ?? []).filter((row) => {
    const localUpdated = local.get(row.id)
    return !localUpdated || Date.parse(String(row.updated_at ?? row.created_at)) >= Date.parse(localUpdated)
  })
  if (newer.length) repository.mergeRemote(entityType, newer)
}

function parseRemoteRows(value: unknown): RemoteSyncRow[] {
  if (!Array.isArray(value)) throw new Error('Supabase devolvió una respuesta de sincronización inesperada.')
  return value.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('Supabase devolvió un registro de sincronización no válido.')
    }
    const row = item as Record<string, unknown>
    if (typeof row.id !== 'string' || typeof row.updated_at !== 'string') {
      throw new Error('Un registro remoto no contiene su identificador o fecha de actualización.')
    }
    return { ...row, id: row.id, updated_at: row.updated_at, deleted_at: typeof row.deleted_at === 'string' ? row.deleted_at : null }
  })
}

function parseSupabaseAccounts(value: unknown): SupabaseAccount[] {
  if (!Array.isArray(value)) throw new Error('Supabase devolvió una lista de cuentas no válida.')
  return value.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('Supabase devolvió una cuenta no válida.')
    }
    const account = item as Record<string, unknown>
    if (typeof account.id !== 'string' || typeof account.createdAt !== 'string') {
      throw new Error('Una cuenta remota no contiene su identificador o fecha de creación.')
    }
    return {
      id: account.id,
      email: nullableString(account.email, 'correo'),
      createdAt: account.createdAt,
      lastSignInAt: nullableString(account.lastSignInAt, 'último inicio de sesión'),
      emailConfirmedAt: nullableString(account.emailConfirmedAt, 'confirmación de correo'),
    }
  })
}

function nullableString(value: unknown, field: string): string | null {
  if (value === null || typeof value === 'string') return value
  throw new Error(`El campo ${field} de una cuenta no es válido.`)
}

function normalizeKey(value: unknown): string {
  return String(value ?? '').trim().toLocaleLowerCase()
}

function describeError(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  if (error && typeof error === 'object') {
    const details = error as { message?: unknown; details?: unknown; hint?: unknown; code?: unknown }
    const parts = [details.message, details.details, details.hint, details.code]
      .filter((part): part is string => typeof part === 'string' && part.length > 0)
    if (parts.length) return parts.join(' — ')
  }
  return String(error)
}
