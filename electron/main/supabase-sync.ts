import { app, BrowserWindow, ipcMain, safeStorage } from 'electron'
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { SqliteInventoryRepository } from '../../database/repository/sqlite-inventory-repository'
import type {
  EquipmentConflictResolution, EquipmentSyncConflict, SupabaseAccount, SupabaseAccountsResult, SyncStatus,
} from '../../src/shared/types'
import { equipmentSyncChanges } from './equipment-sync-identity'
import { personIdentityKey } from './person-sync-identity'
import { isEquipmentAssetTagConflict, isRlsSyncIdConflict } from './supabase-sync-errors'

const supabaseUrl = process.env.VITE_SUPABASE_URL || 'https://khgqpszngxllwizwzncv.supabase.co'
const publishableKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_r2vL2edYpRsaHC0BrBEaBg_LiPOSbcm'
const LOCAL_SYNC_DEBOUNCE_MS = 1_000
const PERIODIC_SYNC_INTERVAL_MS = 60_000

export function registerSupabaseHandlers(repository: SqliteInventoryRepository): () => void {
  let status: SyncStatus = { state: 'idle' }
  let client: SupabaseClient | null = null
  let pendingEquipmentConflict: PendingEquipmentConflict | null = null
  let syncInProgress: Promise<SyncStatus> | null = null
  let syncRequested = false
  let automaticSyncBlocked = false
  let scheduledSync: ReturnType<typeof setTimeout> | null = null

  if (supabaseUrl && publishableKey) {
    client = createClient(supabaseUrl, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    })
  }

  const sessionPath = join(app.getPath('userData'), 'supabase-session.enc')

  function publish(next: SyncStatus): SyncStatus {
    status = next
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send('supabase:status', status)
    }
    return status
  }

  function publishSyncResult(result: SyncResult): SyncStatus {
    pendingEquipmentConflict = result.pendingEquipmentConflict ?? null
    const { pendingEquipmentConflict: _pending, ...nextStatus } = result
    return publish(nextStatus)
  }

  function scheduleAutomaticSync(delay = LOCAL_SYNC_DEBOUNCE_MS): void {
    if (automaticSyncBlocked || !restoreSession()) return
    if (scheduledSync) clearTimeout(scheduledSync)
    scheduledSync = setTimeout(() => {
      scheduledSync = null
      if (!automaticSyncBlocked) void syncNow()
    }, delay)
    scheduledSync.unref()
  }

  async function syncNow(): Promise<SyncStatus> {
    if (syncInProgress) {
      syncRequested = true
      return syncInProgress
    }
    if (!client) return publish({ state: 'error', message: 'Falta configurar la conexión con Supabase.' })
    const session = restoreSession()
    if (!session) return publish({ state: 'signed-out', message: 'Inicia sesión para sincronizar.' })

    const activeClient = client
    const currentSync = (async (): Promise<SyncStatus> => {
      publish({ state: 'syncing', email: status.email, role: status.role })
      try {
        const { data: restoredSession, error: sessionError } = await activeClient.auth.setSession(session)
        if (sessionError) return publish({ state: 'error', email: status.email, role: status.role, message: sessionError.message })
        persistRefreshedSession(restoredSession.session, session)
        const result = await synchronize(activeClient, repository)
        if (result.state === 'error' || result.state === 'conflict') {
          const { data } = await activeClient.auth.getUser()
          result.email = data.user?.email ?? undefined
        }
        automaticSyncBlocked = result.state === 'conflict'
        if (automaticSyncBlocked && scheduledSync) {
          clearTimeout(scheduledSync)
          scheduledSync = null
        }
        return publishSyncResult(result)
      } catch (error) {
        return publish({ state: 'error', email: status.email, role: status.role, message: describeError(error) })
      }
    })()
    syncInProgress = currentSync
    try {
      return await currentSync
    } finally {
      if (syncInProgress === currentSync) syncInProgress = null
      if (syncRequested) {
        syncRequested = false
        scheduleAutomaticSync()
      }
    }
  }

  const periodicSync = setInterval(() => {
    if (!automaticSyncBlocked && restoreSession()) void syncNow()
  }, PERIODIC_SYNC_INTERVAL_MS)
  periodicSync.unref()
  app.on('before-quit', () => {
    clearInterval(periodicSync)
    if (scheduledSync) clearTimeout(scheduledSync)
  })

  async function callInviteFunction(requestBody: Record<string, string>) {
    if (!client) throw new Error('Falta configurar la conexión con Supabase.')
    const session = restoreSession()
    if (!session) throw new Error('Inicia sesión para administrar las cuentas.')
    const { data: restoredSession, error: sessionError } = await client.auth.setSession(session)
    if (sessionError) throw sessionError
    persistRefreshedSession(restoredSession.session, session)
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
    automaticSyncBlocked = false
    const next = publish({ state: 'signed-in', email: result.data.user?.email ?? email, role })
    scheduleAutomaticSync(0)
    return next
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
    automaticSyncBlocked = false
    const next = publish({ state: 'signed-in', email: result.data.user?.email ?? email, role })
    scheduleAutomaticSync(0)
    return next
  })

  ipcMain.handle('supabase:sign-out', async () => {
    if (client) await client.auth.signOut()
    if (existsSync(sessionPath)) unlinkSync(sessionPath)
    if (scheduledSync) clearTimeout(scheduledSync)
    scheduledSync = null
    automaticSyncBlocked = false
    syncRequested = false
    pendingEquipmentConflict = null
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
    automaticSyncBlocked = false
    return syncNow()
  })

  ipcMain.handle('supabase:resolve-equipment-conflict', async (_event, resolution: EquipmentConflictResolution) => {
    if (!client) return publish({ state: 'error', message: 'Falta configurar la conexión con Supabase.' })
    const pending = pendingEquipmentConflict
    if (!pending) {
      return publish({ state: 'error', email: status.email, role: status.role, message: 'No hay un conflicto de equipo pendiente. Inicia otra sincronización.' })
    }
    if (!resolution || typeof resolution !== 'object' || !('action' in resolution)) {
      return publish({ ...status, message: 'La decisión para resolver el conflicto no es válida.' })
    }
    if (resolution.action === 'cancel') {
      automaticSyncBlocked = true
      pendingEquipmentConflict = null
      return publish({
        state: 'signed-in',
        email: status.email,
        role: status.role,
        message: 'Sincronización cancelada. No se modificó ninguno de los dos equipos.',
      })
    }

    try {
      if (resolution.action === 'same') {
        repository.adoptRemoteEquipmentSyncId(pending.localSyncId, pending.remoteSyncId, pending.remoteUpdatedAt)
      } else if (resolution.action === 'different' && typeof resolution.assetTag === 'string') {
        repository.renameEquipmentAssetTag(pending.localId, pending.localSyncId, resolution.assetTag)
      } else {
        return publish({ ...status, message: 'La decisión para resolver el conflicto no es válida.' })
      }

      pendingEquipmentConflict = null
      automaticSyncBlocked = false
      return syncNow()
    } catch (error) {
      return publish({ ...status, message: describeError(error) })
    }
  })

  restoreOnStart()

  async function restoreOnStart(): Promise<void> {
    const session = restoreSession()
    if (!client || !session) {
      publish({ state: 'signed-out' })
      return
    }
    const { data, error } = await client.auth.setSession(session)
    if (error) {
      publish({ state: 'signed-out', message: error.message })
      return
    }
    try {
      persistRefreshedSession(data.session, session)
      const role = await resolveWorkspaceRole(client)
      publish({ state: 'signed-in', email: data.user?.email ?? undefined, role })
      scheduleAutomaticSync(0)
    } catch (reason) {
      publish({ state: 'error', email: data.user?.email ?? undefined, message: describeError(reason) })
    }
  }

  function persistSession(accessToken: string, refreshToken: string): void {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('El cifrado seguro no está disponible.')
    const encrypted = safeStorage.encryptString(JSON.stringify({ accessToken, refreshToken }))
    writeFileSync(sessionPath, encrypted)
  }

  function persistRefreshedSession(
    session: { access_token: string; refresh_token: string } | null,
    previous: { access_token: string; refresh_token: string },
  ): void {
    if (!session || (session.access_token === previous.access_token && session.refresh_token === previous.refresh_token)) return
    persistSession(session.access_token, session.refresh_token)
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

  return () => scheduleAutomaticSync()
}

async function synchronize(client: SupabaseClient, repository: SqliteInventoryRepository): Promise<SyncResult> {
  let snapshot = repository.syncSnapshot()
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
    snapshot = await consolidateDuplicatePeople(client, workspaceId, snapshot, repository)
    await pushTable(client, 'people', workspaceId, 'people', snapshot.people, null, (row) => ({
      id: String(row.syncId), owner_id: ownerId, workspace_id: workspaceId, name: row.name, email: row.email,
      phone: row.phone, area_id: row.areaSyncId || null, status: row.status,
      created_at: row.createdAt, updated_at: row.syncUpdatedAt, deleted_at: null,
    }), snapshot, repository)
    await pushTable(client, 'equipment', workspaceId, 'equipment', snapshot.equipment, 'asset_tag', (row) => ({
      id: String(row.syncId), owner_id: ownerId, workspace_id: workspaceId, asset_tag: row.assetTag, person_id: row.personSyncId || null,
      device_type: row.deviceType, laptop_brand: row.laptopBrand, serial_number: row.serialNumber,
      purchase_date: row.purchaseDate, supplier: row.supplier, purchase_price: row.purchasePrice,
      warranty_expiry_date: row.warrantyExpiryDate,
      ip_address: row.ipAddress, processor: row.processor,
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
    await pushTable(client, 'maintenance_records', workspaceId, 'maintenanceRecords', snapshot.maintenanceRecords, null, (row) => ({
      id: String(row.syncId), owner_id: ownerId, workspace_id: workspaceId,
      equipment_id: row.equipmentSyncId || null, maintenance_date: row.maintenanceDate,
      maintenance_type: row.maintenanceType, technician: row.technician, description: row.description,
      cost: row.cost, next_maintenance_date: row.nextMaintenanceDate, created_at: row.createdAt,
      updated_at: row.syncUpdatedAt, deleted_at: null,
    }), snapshot, repository)

    await pullTable(client, 'areas', workspaceId, snapshot.areas, 'areas', repository)
    await pullTable(client, 'people', workspaceId, snapshot.people, 'people', repository)
    await pullTable(client, 'equipment', workspaceId, snapshot.equipment, 'equipment', repository)
    await pullTable(client, 'components', workspaceId, snapshot.components, 'components', repository)
    await pullTable(client, 'pending_notes', workspaceId, snapshot.pendingNotes, 'pendingNotes', repository)
    await pullTable(client, 'maintenance_records', workspaceId, snapshot.maintenanceRecords, 'maintenanceRecords', repository)

    return { state: 'synced', email: userData.user.email ?? undefined, role, synchronizedAt: new Date().toISOString() }
  } catch (error) {
    if (error instanceof EquipmentTagConflictError) {
      return {
        state: 'conflict',
        email: userData.user.email ?? undefined,
        role,
        message: error.message,
        conflict: error.conflict,
        pendingEquipmentConflict: error.pending,
      }
    }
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
type PendingEquipmentConflict = {
  localId: number
  localSyncId: string
  remoteSyncId: string
  remoteUpdatedAt: string
}
type SyncResult = SyncStatus & { pendingEquipmentConflict?: PendingEquipmentConflict }

class EquipmentTagConflictError extends Error {
  constructor(
    readonly conflict: EquipmentSyncConflict,
    readonly pending: PendingEquipmentConflict,
  ) {
    super(`El identificador "${conflict.assetTag}" aparece en dos equipos. Decide si es el mismo equipo o cambia el identificador local.`)
  }
}

async function pushTable(
  client: SupabaseClient,
  table: string,
  workspaceId: string,
  entityType: 'areas' | 'people' | 'equipment' | 'components' | 'pendingNotes' | 'maintenanceRecords',
  rows: SyncRow[],
  naturalKey: 'name' | 'asset_tag' | null,
  map: (row: SyncRow) => SyncRow,
  snapshot: ReturnType<SqliteInventoryRepository['syncSnapshot']>,
  repository: SqliteInventoryRepository,
): Promise<void> {
  const columns = entityType === 'equipment'
    ? 'id,updated_at,deleted_at,asset_tag,person_id,device_type,laptop_brand,serial_number,purchase_date,supplier,purchase_price,warranty_expiry_date,ip_address,processor,memory_gb,graphics_card,disk_capacity_gb,disk_type,operating_system,maintenance_done,last_maintenance_date,status,notes'
    : entityType === 'maintenanceRecords'
      ? 'id,updated_at,deleted_at,equipment_id,maintenance_date,maintenance_type,technician,description,cost,next_maintenance_date'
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
    const conflict = rows.find((row) => {
      if (row.syncDeleted) return false
      const localKey = entityType === 'equipment' ? row.assetTag : row[naturalKey]
      const existing = keys.get(normalizeKey(localKey))
      if (!existing || existing.id === String(row.syncId)) return false
      if (entityType === 'equipment') {
        const localId = Number(row.id)
        if (!Number.isSafeInteger(localId)) throw new Error('No se pudo identificar el equipo local que tiene el código repetido.')
        throw new EquipmentTagConflictError(equipmentConflictDetails(row, existing), {
          localId,
          localSyncId: String(row.syncId),
          remoteSyncId: existing.id,
          remoteUpdatedAt: existing.updated_at,
        })
      }
      if (remote.has(String(row.syncId))) return false
      return true
    })
    if (conflict) {
      const localKey = entityType === 'equipment' ? conflict.assetTag : conflict[naturalKey]
      throw new Error(`Conflicto en ${table}: "${String(localKey)}" ya existe en el espacio compartido. Renombra o resuelve el registro duplicado y vuelve a sincronizar.`)
    }
  }
  const toPush = rows.filter((row) => !row.syncDeleted && !adoptedRemoteIds.has(String(row.syncId)) && (!remote.has(String(row.syncId)) ||
    Date.parse(String(row.syncUpdatedAt)) >= Date.parse(String(remote.get(String(row.syncId))?.updated_at ?? 0))))
  if (!toPush.length) return
  let rowsToUpsert = toPush
  if (entityType === 'equipment') {
    rowsToUpsert = []
    for (const row of toPush) {
      const existing = remote.get(String(row.syncId))
      if (!existing) {
        rowsToUpsert.push(row)
        continue
      }
      const changes = equipmentSyncChanges(row, existing)
      const { error: updateError } = await client.from(table).update({
        ...changes,
        updated_at: row.syncUpdatedAt,
        deleted_at: null,
      }).eq('id', String(row.syncId)).eq('workspace_id', workspaceId)
      if (updateError) {
        if (isEquipmentAssetTagConflict(updateError)) await throwEquipmentTagConflict(client, workspaceId, columns, row)
        throw new Error(`No se pudieron actualizar los campos modificados del equipo "${String(row.assetTag)}": ${describeError(updateError)}`)
      }
    }
    if (!rowsToUpsert.length) return
  }
  const { error } = await client.from(table).upsert(rowsToUpsert.map(map), { onConflict: 'id' })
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

  for (const row of rowsToUpsert) {
    const result = await client.from(table).upsert([map(row)], { onConflict: 'id' })
    if (!result.error) continue
    if (entityType === 'equipment' && isEquipmentAssetTagConflict(result.error)) {
      await throwEquipmentTagConflict(client, workspaceId, columns, row)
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
        await throwEquipmentTagConflict(client, workspaceId, columns, row)
      }
      throw new Error(`No se pudo guardar el registro de ${table} tras renovar su identificador local: ${describeError(retry.error)}`)
    }
  }
}

async function consolidateDuplicatePeople(
  client: SupabaseClient,
  workspaceId: string,
  snapshot: ReturnType<SqliteInventoryRepository['syncSnapshot']>,
  repository: SqliteInventoryRepository,
): Promise<ReturnType<SqliteInventoryRepository['syncSnapshot']>> {
  const { data, error } = await client.from('people')
    .select('id,updated_at,deleted_at,created_at,name,email,phone,area_id,status')
    .eq('workspace_id', workspaceId)
  if (error) throw new Error(`No se pudieron revisar posibles personas duplicadas: ${describeError(error)}`)

  const activeRemote = parseRemoteRows(data).filter((row) => !row.deleted_at)
  const remoteGroups = groupPeople(activeRemote)
  const canonicalByIdentity = new Map<string, RemoteSyncRow>()
  for (const [identity, group] of remoteGroups) {
    const ordered = [...group].sort((left, right) =>
      timestamp(left.created_at || left.updated_at) - timestamp(right.created_at || right.updated_at) ||
      left.id.localeCompare(right.id))
    const canonical = ordered[0]
    const latest = [...group].sort((left, right) =>
      timestamp(right.updated_at) - timestamp(left.updated_at) || left.id.localeCompare(right.id))[0]
    if (canonical.status !== latest.status || canonical.updated_at !== latest.updated_at) {
      const { error: updateError } = await client.from('people').update({
        status: latest.status,
        updated_at: latest.updated_at,
      }).eq('workspace_id', workspaceId).eq('id', canonical.id)
      if (updateError) throw new Error(`No se pudo conservar la versión más reciente de una persona: ${describeError(updateError)}`)
    }

    for (const duplicate of ordered.slice(1)) {
      const movedAt = new Date().toISOString()
      const { error: equipmentError } = await client.from('equipment').update({
        person_id: canonical.id,
        updated_at: movedAt,
      }).eq('workspace_id', workspaceId).eq('person_id', duplicate.id)
      if (equipmentError) throw new Error(`No se pudieron conservar los equipos de una persona duplicada: ${describeError(equipmentError)}`)
      const { error: deleteError } = await client.from('people').update({
        deleted_at: movedAt,
        updated_at: movedAt,
      }).eq('workspace_id', workspaceId).eq('id', duplicate.id).is('deleted_at', null)
      if (deleteError) throw new Error(`No se pudo retirar una copia duplicada de una persona: ${describeError(deleteError)}`)
    }
    canonicalByIdentity.set(identity, { ...canonical, status: latest.status, updated_at: latest.updated_at })
  }

  for (const [identity, group] of groupPeople(snapshot.people.filter((row) => !row.syncDeleted))) {
    const remote = canonicalByIdentity.get(identity)
    const localLatest = [...group].sort((left, right) =>
      timestamp(right.syncUpdatedAt) - timestamp(left.syncUpdatedAt) || Number(left.id) - Number(right.id))[0]
    const keep = (remote && group.find((row) => String(row.syncId) === remote.id)) || localLatest
    const localWins = !remote || timestamp(localLatest.syncUpdatedAt) >= timestamp(remote.updated_at)
    const mergedStatus = personStatus(localWins ? localLatest.status : remote.status)
    const mergedUpdatedAt = localWins ? String(localLatest.syncUpdatedAt) : remote.updated_at
    const remoteSyncId = remote?.id ?? String(keep.syncId)
    const duplicateIds = group.filter((row) => row !== keep).map((row) => Number(row.id))
    if (duplicateIds.length || String(keep.syncId) !== remoteSyncId) {
      const keepId = Number(keep.id)
      if (!Number.isSafeInteger(keepId) || duplicateIds.some((id) => !Number.isSafeInteger(id))) {
        throw new Error('No se pudieron identificar las filas locales de las personas repetidas.')
      }
      repository.mergeDuplicatePeople(keepId, duplicateIds, remoteSyncId, mergedStatus, mergedUpdatedAt)
    }
  }
  return repository.syncSnapshot()
}

function groupPeople<T extends SyncRow>(rows: T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    const identity = personIdentityKey(row)
    if (!identity) continue
    const group = groups.get(identity) ?? []
    group.push(row)
    groups.set(identity, group)
  }
  return groups
}

function timestamp(value: unknown): number {
  const parsed = Date.parse(String(value ?? ''))
  return Number.isNaN(parsed) ? 0 : parsed
}

function personStatus(value: unknown): 'Activo' | 'Inactivo' {
  if (value === 'Activo' || value === 'Inactivo') return value
  throw new Error('Una persona duplicada tiene un estado no válido.')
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

async function throwEquipmentTagConflict(
  client: SupabaseClient,
  workspaceId: string,
  columns: string,
  local: SyncRow,
): Promise<never> {
  const { data, error } = await client.from('equipment').select(columns).eq('workspace_id', workspaceId)
  if (error) throw new Error(`No se pudo consultar el equipo que tiene el identificador repetido: ${describeError(error)}`)
  const assetTag = normalizeKey(local.assetTag)
  const remote = parseRemoteRows(data).find((row) => !row.deleted_at && normalizeKey(row.asset_tag) === assetTag)
  if (!remote || remote.id === String(local.syncId)) throw equipmentAssetTagConflict(local)
  const localId = Number(local.id)
  if (!Number.isSafeInteger(localId)) throw new Error('No se pudo identificar el equipo local que tiene el código repetido.')
  throw new EquipmentTagConflictError(equipmentConflictDetails(local, remote), {
    localId,
    localSyncId: String(local.syncId),
    remoteSyncId: remote.id,
    remoteUpdatedAt: remote.updated_at,
  })
}

function equipmentConflictDetails(local: SyncRow, remote: RemoteSyncRow): EquipmentSyncConflict {
  const localId = Number(local.id)
  if (!Number.isSafeInteger(localId)) throw new Error('No se pudo identificar el equipo local que tiene el código repetido.')
  return {
    localId,
    assetTag: String(local.assetTag ?? ''),
    local: {
      assetTag: String(local.assetTag ?? ''),
      deviceType: String(local.deviceType ?? ''),
      laptopBrand: String(local.laptopBrand ?? ''),
      serialNumber: String(local.serialNumber ?? ''),
      ipAddress: String(local.ipAddress ?? ''),
      processor: String(local.processor ?? ''),
      memoryGb: nullableNumber(local.memoryGb),
      diskCapacityGb: nullableNumber(local.diskCapacityGb),
      maintenanceDone: Boolean(local.maintenanceDone),
      lastMaintenanceDate: nullableSyncString(local.lastMaintenanceDate),
    },
    remote: {
      assetTag: String(remote.asset_tag ?? ''),
      deviceType: String(remote.device_type ?? ''),
      laptopBrand: String(remote.laptop_brand ?? ''),
      serialNumber: String(remote.serial_number ?? ''),
      ipAddress: String(remote.ip_address ?? ''),
      processor: String(remote.processor ?? ''),
      memoryGb: nullableNumber(remote.memory_gb),
      diskCapacityGb: nullableNumber(remote.disk_capacity_gb),
      maintenanceDone: Boolean(remote.maintenance_done),
      lastMaintenanceDate: nullableSyncString(remote.last_maintenance_date),
    },
  }
}

function nullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function nullableSyncString(value: unknown): string | null {
  return value === null || value === undefined || value === '' ? null : String(value)
}

function updateSnapshotReferences(
  snapshot: ReturnType<SqliteInventoryRepository['syncSnapshot']>,
  entityType: 'areas' | 'people' | 'equipment' | 'components' | 'pendingNotes' | 'maintenanceRecords',
  previousId: string,
  replacementId: string,
): void {
  const rows = entityType === 'areas'
    ? snapshot.people
    : entityType === 'people'
      ? snapshot.equipment
      : entityType === 'equipment'
        ? [...snapshot.components, ...snapshot.maintenanceRecords]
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
  entityType: 'areas' | 'people' | 'equipment' | 'components' | 'pendingNotes' | 'maintenanceRecords',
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
