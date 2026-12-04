import initSqlJs, { Database as SqlDatabase, SqlValue } from 'sql.js'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { runMigrations } from '../migrations/runner'
import type { ComponentInput, DashboardSummary, Equipment, EquipmentInput, InventoryComponent, MaintenanceRecord, MaintenanceRecordInput, PasswordEntry, PasswordInput, Person, PersonInput, Area, PendingNote, PendingNoteInput } from '../../src/shared/types'

interface Db {
  pragma(value: string): void
  exec(sql: string): void
  prepare<T>(sql: string): {
    get(...params: unknown[]): T | undefined
    all(...params: unknown[]): T[]
    run(...params: unknown[]): { changes: number; lastInsertRowid: number }
  }
  close(): void
}

class PersistedSqlJsDatabase implements Db {
  constructor(private readonly database: SqlDatabase, private readonly filePath: string) {}

  pragma(value: string): void { this.database.exec(`PRAGMA ${value}`) }
  exec(sql: string): void { this.database.exec(sql); this.persist() }

  prepare<T>(sql: string) {
    return {
      get: (...params: unknown[]) => {
        const statement = this.database.prepare(sql)
        try {
          statement.bind(params as SqlValue[])
          return statement.step() ? statement.getAsObject() as T : undefined
        } finally { statement.free() }
      },
      all: (...params: unknown[]) => {
        const statement = this.database.prepare(sql)
        const rows: T[] = []
        try {
          statement.bind(params as SqlValue[])
          while (statement.step()) rows.push(statement.getAsObject() as T)
          return rows
        } finally { statement.free() }
      },
      run: (...params: unknown[]) => {
        this.database.run(sql, params as SqlValue[])
        const changes = this.database.getRowsModified()
        const idResult = this.database.exec('SELECT last_insert_rowid() AS id')[0]?.values[0]?.[0]
        this.persist()
        return { changes, lastInsertRowid: Number(idResult ?? 0) }
      },
    }
  }

  close(): void { this.persist(); this.database.close() }

  private persist(): void {
    mkdirSync(dirname(this.filePath), { recursive: true })
    const temporaryPath = `${this.filePath}.tmp`
    writeFileSync(temporaryPath, Buffer.from(this.database.export()))
    renameSync(temporaryPath, this.filePath)
  }
}

const equipmentSelect = `
  SELECT e.id, e.asset_tag AS assetTag, e.person_id AS personId, p.name AS personName,
    a.name AS areaName, e.device_type AS deviceType, e.laptop_brand AS laptopBrand,
    e.serial_number AS serialNumber, e.purchase_date AS purchaseDate, e.supplier,
    e.purchase_price AS purchasePrice, e.warranty_expiry_date AS warrantyExpiryDate,
    e.ip_address AS ipAddress, e.processor, e.memory_gb AS memoryGb, e.graphics_card AS graphicsCard,
    e.disk_capacity_gb AS diskCapacityGb, e.disk_type AS diskType,
    e.operating_system AS operatingSystem, e.maintenance_done AS maintenanceDone,
    e.last_maintenance_date AS lastMaintenanceDate, e.status, e.notes,
    (SELECT COUNT(*) FROM components c WHERE c.equipment_id = e.id AND c.sync_deleted = 0) AS componentCount,
    e.created_at AS createdAt
  FROM equipment e
  LEFT JOIN people p ON p.id = e.person_id
  LEFT JOIN areas a ON a.id = p.area_id
`

export class SqliteInventoryRepository {
  constructor(private readonly db: Db) {}

  static async open(filePath: string): Promise<SqliteInventoryRepository> {
    const SQL = await initSqlJs({ useOldExtensionFunctions: false, locateFile: (file) => join(dirname(require.resolve('sql.js')), file) })
    const database = existsSync(filePath) ? new SQL.Database(readFileSync(filePath)) : new SQL.Database()
    const db = new PersistedSqlJsDatabase(database, filePath)
    db.pragma('foreign_keys = ON')
    runMigrations(db)
    const repository = new SqliteInventoryRepository(db)
    repository.ensureSyncIds()
    return repository
  }

  close(): void {
    this.db.close()
  }

  ensureSyncIds(): void {
    for (const table of ['areas', 'people', 'equipment', 'components', 'pending_notes', 'maintenance_records']) {
      const rows = this.db.prepare<{ id: number }>(`SELECT id FROM ${table} WHERE sync_id IS NULL`).all()
      for (const row of rows) {
        this.db.prepare(`UPDATE ${table} SET sync_id = ?, sync_updated_at = COALESCE(sync_updated_at, datetime('now')) WHERE id = ?`)
          .run(randomUUID(), row.id)
      }
    }
  }

  syncSnapshot(): {
    areas: SyncRow[]; people: SyncRow[]; equipment: SyncRow[]; components: SyncRow[]; pendingNotes: SyncRow[]; maintenanceRecords: SyncRow[]
  } {
    this.ensureSyncIds()
    return {
      areas: this.db.prepare<SyncRow>(`SELECT id, sync_id AS syncId, name, created_at AS createdAt,
        COALESCE(sync_updated_at, created_at) AS syncUpdatedAt, sync_deleted AS syncDeleted FROM areas`).all(),
      people: this.db.prepare<SyncRow>(`SELECT p.id, p.sync_id AS syncId, p.name, p.email, p.phone,
        a.sync_id AS areaSyncId, p.status, p.created_at AS createdAt,
        COALESCE(p.sync_updated_at, p.created_at) AS syncUpdatedAt, p.sync_deleted AS syncDeleted
        FROM people p LEFT JOIN areas a ON a.id = p.area_id`).all(),
      equipment: this.db.prepare<SyncRow>(`SELECT e.id, e.sync_id AS syncId, e.asset_tag AS assetTag,
        p.sync_id AS personSyncId, e.device_type AS deviceType, e.laptop_brand AS laptopBrand,
        e.serial_number AS serialNumber, e.purchase_date AS purchaseDate, e.supplier,
        e.purchase_price AS purchasePrice, e.warranty_expiry_date AS warrantyExpiryDate, e.ip_address AS ipAddress,
        e.processor, e.memory_gb AS memoryGb, e.graphics_card AS graphicsCard,
        e.disk_capacity_gb AS diskCapacityGb, e.disk_type AS diskType,
        e.operating_system AS operatingSystem, e.maintenance_done AS maintenanceDone,
        e.last_maintenance_date AS lastMaintenanceDate, e.status, e.notes,
        e.created_at AS createdAt, COALESCE(e.sync_updated_at, e.created_at) AS syncUpdatedAt,
        e.sync_deleted AS syncDeleted FROM equipment e LEFT JOIN people p ON p.id = e.person_id`).all(),
      components: this.db.prepare<SyncRow>(`SELECT c.id, c.sync_id AS syncId, c.name, c.category,
        c.brand, c.model, c.serial_number AS serialNumber, e.sync_id AS equipmentSyncId,
        c.created_at AS createdAt, COALESCE(c.sync_updated_at, c.created_at) AS syncUpdatedAt,
        c.sync_deleted AS syncDeleted FROM components c LEFT JOIN equipment e ON e.id = c.equipment_id`).all(),
      pendingNotes: this.db.prepare<SyncRow>(`SELECT id, sync_id AS syncId, title, content,
        completed, created_at AS createdAt, COALESCE(sync_updated_at, created_at) AS syncUpdatedAt,
        sync_deleted AS syncDeleted FROM pending_notes`).all(),
      maintenanceRecords: this.db.prepare<SyncRow>(`SELECT m.id, m.sync_id AS syncId,
        e.sync_id AS equipmentSyncId, m.maintenance_date AS maintenanceDate,
        m.maintenance_type AS maintenanceType, m.technician, m.description, m.cost,
        m.next_maintenance_date AS nextMaintenanceDate, m.created_at AS createdAt,
        COALESCE(m.sync_updated_at, m.created_at) AS syncUpdatedAt, m.sync_deleted AS syncDeleted
        FROM maintenance_records m LEFT JOIN equipment e ON e.id = m.equipment_id`).all(),
    }
  }

  regenerateSyncId(entityType: 'areas' | 'people' | 'equipment' | 'components' | 'pendingNotes' | 'maintenanceRecords', syncId: string): string {
    const table = entityType === 'pendingNotes' ? 'pending_notes' : entityType === 'maintenanceRecords' ? 'maintenance_records' : entityType
    const replacementId = randomUUID()
    const result = this.db.prepare(`UPDATE ${table} SET sync_id = ? WHERE sync_id = ?`).run(replacementId, syncId)
    if (result.changes !== 1) throw new Error(`No se encontró el registro local para renovar su identificador de sincronización (${entityType}).`)
    return replacementId
  }

  adoptRemoteAreaSyncId(localSyncId: string, remoteSyncId: string): void {
    if (localSyncId === remoteSyncId) return
    const existing = this.db.prepare<{ id: number }>('SELECT id FROM areas WHERE sync_id = ?').get(remoteSyncId)
    if (existing) throw new Error('No se puede vincular el área: el identificador compartido ya pertenece a otra área local.')
    const result = this.db.prepare('UPDATE areas SET sync_id = ? WHERE sync_id = ?').run(remoteSyncId, localSyncId)
    if (result.changes !== 1) throw new Error('No se encontró el área local para vincularla con el registro compartido.')
  }

  adoptRemoteEquipmentSyncId(localSyncId: string, remoteSyncId: string, remoteUpdatedAt: string): void {
    if (localSyncId === remoteSyncId) return
    const existing = this.db.prepare<{ id: number }>('SELECT id FROM equipment WHERE sync_id = ?').get(remoteSyncId)
    if (existing) throw new Error('No se puede vincular el equipo: el identificador compartido ya pertenece a otro equipo local.')
    const result = this.db.prepare('UPDATE equipment SET sync_id = ?, sync_updated_at = ? WHERE sync_id = ?')
      .run(remoteSyncId, remoteUpdatedAt, localSyncId)
    if (result.changes !== 1) throw new Error('No se encontró el equipo local para vincularlo con el registro compartido.')
  }

  mergeDuplicatePeople(
    keepId: number,
    duplicateIds: number[],
    remoteSyncId: string,
    status: 'Activo' | 'Inactivo',
    updatedAt: string,
  ): void {
    const keep = this.db.prepare<{ id: number }>('SELECT id FROM people WHERE id = ? AND sync_deleted = 0').get(keepId)
    if (!keep) throw new Error('No se encontró la persona local que se conservará.')
    const duplicates = [...new Set(duplicateIds)].filter((id) => id !== keepId)
    for (const id of duplicates) {
      if (!this.db.prepare<{ id: number }>('SELECT id FROM people WHERE id = ? AND sync_deleted = 0').get(id)) {
        throw new Error('Una persona duplicada cambió durante la sincronización. Vuelve a sincronizar.')
      }
    }

    const existingSyncId = this.db.prepare<{ id: number }>('SELECT id FROM people WHERE sync_id = ?').get(remoteSyncId)
    if (existingSyncId && existingSyncId.id !== keepId && !duplicates.includes(existingSyncId.id)) {
      throw new Error('No se pueden combinar las personas: el identificador compartido ya pertenece a otra persona local.')
    }

    for (const id of duplicates) {
      this.db.prepare('UPDATE equipment SET person_id = ? WHERE person_id = ?').run(keepId, id)
      this.db.prepare('DELETE FROM sync_queue WHERE entity_type = ? AND entity_id = ?').run('people', id)
      this.db.prepare('DELETE FROM people WHERE id = ?').run(id)
    }
    const result = this.db.prepare(`UPDATE people SET sync_id = ?, status = ?, sync_updated_at = ?, sync_deleted = 0
      WHERE id = ?`).run(remoteSyncId, status, updatedAt, keepId)
    if (result.changes !== 1) throw new Error('No se pudo actualizar la persona que se conservará.')
  }

  renameEquipmentAssetTag(id: number, expectedSyncId: string, value: string): void {
    const assetTag = required(value, 'El identificador del equipo es obligatorio.')
    const duplicate = this.db.prepare<{ id: number }>(`SELECT id FROM equipment
      WHERE asset_tag = ? COLLATE NOCASE AND id != ? AND sync_deleted = 0`).get(assetTag, id)
    if (duplicate) throw new Error(`El identificador "${assetTag}" ya está asignado a otro equipo local.`)
    const result = this.db.prepare(`UPDATE equipment SET asset_tag = ?, sync_updated_at = datetime('now')
      WHERE id = ? AND sync_id = ? AND sync_deleted = 0`).run(assetTag, id, expectedSyncId)
    if (result.changes !== 1) throw new Error('El equipo cambió mientras se resolvía el conflicto. Vuelve a sincronizar.')
  }

  mergeRemote(entityType: 'areas' | 'people' | 'equipment' | 'components' | 'pendingNotes' | 'maintenanceRecords', rows: SyncRow[]): void {
    for (const row of rows) {
      const syncId = String(row.id)
      const deleted = Boolean(row.deleted_at)
      if (deleted) {
        const table = entityType === 'pendingNotes' ? 'pending_notes' : entityType === 'maintenanceRecords' ? 'maintenance_records' : entityType
        this.db.prepare(`UPDATE ${table} SET sync_deleted = 1 WHERE sync_id = ?`).run(syncId)
        continue
      }
      const updatedAt = String(row.updated_at || row.created_at || new Date().toISOString())
      if (entityType === 'areas') {
        const existing = this.db.prepare<{ id: number }>('SELECT id FROM areas WHERE sync_id = ?').get(syncId)
        if (existing) this.db.prepare('UPDATE areas SET name = ?, sync_updated_at = ?, sync_deleted = 0 WHERE sync_id = ?')
          .run(row.name, updatedAt, syncId)
        else this.db.prepare('INSERT INTO areas (name, sync_id, sync_updated_at) VALUES (?, ?, ?)')
          .run(row.name, syncId, updatedAt)
      } else if (entityType === 'people') {
        const existing = this.db.prepare<{ id: number }>('SELECT id FROM people WHERE sync_id = ?').get(syncId)
        const areaId = row.area_id
          ? this.db.prepare<{ id: number }>('SELECT id FROM areas WHERE sync_id = ?').get(String(row.area_id))?.id ?? null
          : null
        if (existing) this.db.prepare('UPDATE people SET name = ?, email = ?, phone = ?, area_id = ?, status = ?, sync_updated_at = ?, sync_deleted = 0 WHERE sync_id = ?')
          .run(row.name, row.email || '', row.phone || '', areaId, row.status || 'Activo', updatedAt, syncId)
        else this.db.prepare('INSERT INTO people (name, email, phone, area_id, status, sync_id, sync_updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(row.name, row.email || '', row.phone || '', areaId, row.status || 'Activo', syncId, updatedAt)
      } else if (entityType === 'equipment') {
        const existing = this.db.prepare<{ id: number }>('SELECT id FROM equipment WHERE sync_id = ?').get(syncId)
        const personId = row.person_id
          ? this.db.prepare<{ id: number }>('SELECT id FROM people WHERE sync_id = ?').get(String(row.person_id))?.id ?? null
          : null
        const values = [row.asset_tag, personId, row.device_type || 'Escritorio', row.laptop_brand || '', row.serial_number || '',
          row.purchase_date || null, row.supplier || '', row.purchase_price ?? null, row.warranty_expiry_date || null, row.ip_address || '',
          row.processor || '', row.memory_gb ?? null, row.graphics_card || '', row.disk_capacity_gb ?? null,
          row.disk_type || null, row.operating_system || null, row.maintenance_done ? 1 : 0,
          row.last_maintenance_date || null, row.status || 'Operativo', row.notes || '', updatedAt, syncId]
        if (existing) this.db.prepare(`UPDATE equipment SET asset_tag = ?, person_id = ?, device_type = ?, laptop_brand = ?, serial_number = ?,
          purchase_date = ?, supplier = ?, purchase_price = ?, warranty_expiry_date = ?, ip_address = ?,
          processor = ?, memory_gb = ?, graphics_card = ?, disk_capacity_gb = ?, disk_type = ?,
          operating_system = ?, maintenance_done = ?, last_maintenance_date = ?, status = ?, notes = ?,
          sync_updated_at = ?, sync_deleted = 0 WHERE sync_id = ?`).run(...values)
        else this.db.prepare(`INSERT INTO equipment (asset_tag, person_id, device_type, laptop_brand, serial_number,
          purchase_date, supplier, purchase_price, warranty_expiry_date, ip_address, processor,
          memory_gb, graphics_card, disk_capacity_gb, disk_type, operating_system, maintenance_done,
          last_maintenance_date, status, notes, sync_id, sync_updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)` )
          .run(...values.slice(0, -2), syncId, updatedAt)
      } else if (entityType === 'components') {
        const existing = this.db.prepare<{ id: number }>('SELECT id FROM components WHERE sync_id = ?').get(syncId)
        const equipmentId = row.equipment_id
          ? this.db.prepare<{ id: number }>('SELECT id FROM equipment WHERE sync_id = ?').get(String(row.equipment_id))?.id ?? null
          : null
        if (existing) this.db.prepare(`UPDATE components SET name = ?, category = ?, brand = ?, model = ?,
          serial_number = ?, equipment_id = ?, sync_updated_at = ?, sync_deleted = 0 WHERE sync_id = ?`)
          .run(row.name, row.category, row.brand || '', row.model || '', row.serial_number || '', equipmentId, updatedAt, syncId)
        else this.db.prepare(`INSERT INTO components (name, category, brand, model, serial_number, equipment_id, sync_id, sync_updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(row.name, row.category, row.brand || '', row.model || '', row.serial_number || '', equipmentId, syncId, updatedAt)
      } else if (entityType === 'maintenanceRecords') {
        const existing = this.db.prepare<{ id: number }>('SELECT id FROM maintenance_records WHERE sync_id = ?').get(syncId)
        const equipmentId = row.equipment_id
          ? this.db.prepare<{ id: number }>('SELECT id FROM equipment WHERE sync_id = ?').get(String(row.equipment_id))?.id ?? null
          : null
        const values = [equipmentId, row.maintenance_date, row.maintenance_type, row.technician || '',
          row.description, row.cost ?? null, row.next_maintenance_date || null, updatedAt, syncId]
        if (existing) this.db.prepare(`UPDATE maintenance_records SET equipment_id = ?, maintenance_date = ?,
          maintenance_type = ?, technician = ?, description = ?, cost = ?, next_maintenance_date = ?,
          sync_updated_at = ?, sync_deleted = 0 WHERE sync_id = ?`).run(...values)
        else this.db.prepare(`INSERT INTO maintenance_records (equipment_id, maintenance_date, maintenance_type,
          technician, description, cost, next_maintenance_date, sync_updated_at, sync_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(...values)
      } else {
        const existing = this.db.prepare<{ id: number }>('SELECT id FROM pending_notes WHERE sync_id = ?').get(syncId)
        if (existing) this.db.prepare(`UPDATE pending_notes SET title = ?, content = ?, completed = ?, sync_updated_at = ?, sync_deleted = 0 WHERE sync_id = ?`)
          .run(row.title, row.content || '', row.completed ? 1 : 0, updatedAt, syncId)
        else this.db.prepare(`INSERT INTO pending_notes (title, content, completed, sync_id, sync_updated_at) VALUES (?, ?, ?, ?, ?)`)
          .run(row.title, row.content || '', row.completed ? 1 : 0, syncId, updatedAt)
      }
    }
  }

  queueSyncDelete(entityType: 'areas' | 'people' | 'equipment' | 'components' | 'pending_notes' | 'maintenance_records', id: number): void {
    const table = entityType
    const row = this.db.prepare<{ sync_id: string }>(`SELECT sync_id FROM ${table} WHERE id = ?`).get(id)
    if (row?.sync_id) {
      this.db.prepare('INSERT INTO sync_queue (entity_type, entity_id, sync_id, operation) VALUES (?, ?, ?, ?)')
        .run(entityType, id, row.sync_id, 'delete')
    }
  }

  syncQueue(): { id: number; entityType: string; syncId: string }[] {
    return this.db.prepare<{ id: number; entityType: string; syncId: string }>(`
      SELECT id, entity_type AS entityType, sync_id AS syncId
      FROM sync_queue WHERE operation = 'delete' AND sync_id IS NOT NULL
      ORDER BY id
    `).all()
  }

  clearSyncQueue(ids: number[]): void {
    for (const id of ids) this.db.prepare('DELETE FROM sync_queue WHERE id = ?').run(id)
  }

  dashboard(): DashboardSummary {
    const counts = this.db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM people WHERE status = 'Activo' AND sync_deleted = 0) AS peopleCount,
        (SELECT COUNT(*) FROM equipment WHERE sync_deleted = 0) AS equipmentCount,
        (SELECT COUNT(*) FROM components WHERE sync_deleted = 0) AS componentCount,
        (SELECT COUNT(*) FROM equipment WHERE person_id IS NULL AND sync_deleted = 0) AS unassignedEquipment,
        (SELECT COUNT(*) FROM equipment WHERE status = 'Mantenimiento' AND sync_deleted = 0) AS maintenancePending,
        (SELECT COUNT(*) FROM equipment WHERE status = 'Operativo' AND sync_deleted = 0) AS operationalEquipment,
        (SELECT COUNT(*) FROM equipment WHERE status = 'Baja' AND sync_deleted = 0) AS retiredEquipment
    `).get() as Pick<DashboardSummary, 'peopleCount' | 'equipmentCount' | 'componentCount' | 'unassignedEquipment' | 'maintenancePending'>
      & { operationalEquipment: number; retiredEquipment: number }
    const equipmentTypeCounts = this.db.prepare(`
      SELECT device_type AS deviceType, COUNT(*) AS count
      FROM equipment
      WHERE sync_deleted = 0
      GROUP BY device_type
      ORDER BY count DESC, device_type COLLATE NOCASE
    `).all() as DashboardSummary['equipmentTypeCounts']
    const recentPeople = this.db.prepare(`
      SELECT p.id, p.name, p.email, p.phone, p.area_id AS areaId, a.name AS areaName,
        (SELECT e.id FROM equipment e WHERE e.person_id = p.id AND e.sync_deleted = 0 ORDER BY e.created_at DESC LIMIT 1) AS equipmentId,
        (SELECT e.asset_tag FROM equipment e WHERE e.person_id = p.id AND e.sync_deleted = 0 ORDER BY e.created_at DESC LIMIT 1) AS assetTag,
        p.status, p.created_at AS createdAt
      FROM people p
      LEFT JOIN areas a ON a.id = p.area_id AND a.sync_deleted = 0
      WHERE p.sync_deleted = 0
      ORDER BY p.created_at DESC, p.name COLLATE NOCASE
      LIMIT 5
    `).all() as Person[]
    return {
      peopleCount: counts.peopleCount,
      equipmentCount: counts.equipmentCount,
      componentCount: counts.componentCount,
      unassignedEquipment: counts.unassignedEquipment,
      maintenancePending: counts.maintenancePending,
      equipmentStatusCounts: {
        Operativo: counts.operationalEquipment,
        Mantenimiento: counts.maintenancePending,
        Baja: counts.retiredEquipment,
      },
      equipmentTypeCounts,
      recentEquipment: this.listEquipment('').slice(0, 5),
      recentPeople,
    }
  }

  listPeople(search = ''): Person[] {
    const term = `%${search.trim()}%`
    return this.db.prepare(`
      SELECT p.id, p.name, p.email, p.phone, p.area_id AS areaId, a.name AS areaName,
        e.id AS equipmentId, e.asset_tag AS assetTag, p.status, p.created_at AS createdAt
      FROM people p
      LEFT JOIN areas a ON a.id = p.area_id AND a.sync_deleted = 0
      LEFT JOIN equipment e ON e.person_id = p.id AND e.sync_deleted = 0
      WHERE p.sync_deleted = 0 AND (p.name LIKE ? OR p.email LIKE ? OR a.name LIKE ? OR e.asset_tag LIKE ?)
      ORDER BY p.name COLLATE NOCASE
    `).all(term, term, term, term) as Person[]
  }

  savePerson(input: PersonInput, id?: number): Person {
    const name = required(input.name, 'El nombre de la persona es obligatorio.')
    const areaId = input.areaId || null
    if (areaId && !this.db.prepare('SELECT id FROM areas WHERE id = ? AND sync_deleted = 0').get(areaId)) throw new Error('El área seleccionada ya no existe.')
    if (id) {
      const result = this.db.prepare('UPDATE people SET name = ?, email = ?, phone = ?, area_id = ?, status = ?, sync_updated_at = datetime(\'now\') WHERE id = ?')
        .run(name, clean(input.email), clean(input.phone), areaId, input.status, id)
      if (!result.changes) throw new Error('No se encontró la persona.')
      return this.listPeople('').find((person) => person.id === id)!
    }
    const result = this.db.prepare('INSERT INTO people (name, email, phone, area_id, status) VALUES (?, ?, ?, ?, ?)')
      .run(name, clean(input.email), clean(input.phone), areaId, input.status)
    return this.listPeople('').find((person) => person.id === Number(result.lastInsertRowid))!
  }

  deletePerson(id: number): void {
    this.queueSyncDelete('people', id)
    const result = this.db.prepare('DELETE FROM people WHERE id = ?').run(id)
    if (!result.changes) throw new Error('No se encontró la persona.')
  }

  listEquipment(search = ''): Equipment[] {
    const term = `%${search.trim()}%`
    const rows = this.db.prepare(`${equipmentSelect}
      WHERE e.sync_deleted = 0 AND (e.asset_tag LIKE ? OR e.ip_address LIKE ? OR p.name LIKE ? OR e.processor LIKE ? OR e.operating_system LIKE ?
        OR e.device_type LIKE ? OR e.laptop_brand LIKE ? OR e.serial_number LIKE ? OR e.supplier LIKE ?
        OR e.purchase_date LIKE ? OR e.warranty_expiry_date LIKE ?)
      ORDER BY e.created_at DESC, e.asset_tag COLLATE NOCASE
    `).all(term, term, term, term, term, term, term, term, term, term, term) as (Omit<Equipment, 'maintenanceDone'> & { maintenanceDone: number })[]
    return rows.map((row) => ({ ...row, maintenanceDone: Boolean(row.maintenanceDone) }))
  }

  saveEquipment(input: EquipmentInput, id?: number): Equipment {
    const assetTag = required(input.assetTag, 'El identificador del equipo es obligatorio.')
    if (!['Laptop', 'Escritorio', 'Impresora', 'Monitor'].includes(input.deviceType)) throw new Error('El tipo de equipo seleccionado no es válido.')
    const laptopBrand = input.deviceType === 'Laptop' ? required(input.laptopBrand, 'La marca de la laptop es obligatoria.') : clean(input.laptopBrand)
    const serialNumber = input.deviceType === 'Monitor' || input.deviceType === 'Escritorio' ? clean(input.serialNumber) : ''
    const isComputer = input.deviceType === 'Laptop' || input.deviceType === 'Escritorio'
    const memoryGb = input.memoryGb === null ? null : Number(input.memoryGb)
    if (memoryGb !== null && (!Number.isInteger(memoryGb) || memoryGb < 0)) throw new Error('La memoria debe ser un número entero igual o mayor que cero.')
    const diskCapacityGb = input.diskCapacityGb === null ? null : Number(input.diskCapacityGb)
    if (diskCapacityGb !== null && (!Number.isInteger(diskCapacityGb) || diskCapacityGb < 0)) throw new Error('La capacidad del disco debe ser un número entero igual o mayor que cero.')
    if (input.operatingSystem && !['Windows 10', 'Windows 11'].includes(input.operatingSystem)) throw new Error('El sistema operativo seleccionado no es válido.')
    const lastMaintenanceDate = input.maintenanceDone ? clean(input.lastMaintenanceDate) || null : null
    if (lastMaintenanceDate && !/^\d{4}-\d{2}-\d{2}$/.test(lastMaintenanceDate)) throw new Error('La fecha del último mantenimiento no es válida.')
    const purchaseDate = optionalDate(input.purchaseDate, 'La fecha de compra no es válida.')
    const warrantyExpiryDate = optionalDate(input.warrantyExpiryDate, 'La fecha de vencimiento de garantía no es válida.')
    const purchasePrice = optionalAmount(input.purchasePrice, 'El precio de compra debe ser igual o mayor que cero.')
    if (input.personId && !this.db.prepare("SELECT id FROM people WHERE id = ? AND status = 'Activo' AND sync_deleted = 0").get(input.personId)) {
      throw new Error('La persona seleccionada no existe o está inactiva.')
    }
    const processor = isComputer ? clean(input.processor) : ''
    const finalMemoryGb = isComputer ? memoryGb : null
    const graphicsCard = isComputer ? clean(input.graphicsCard) : ''
    const finalDiskCapacityGb = isComputer ? diskCapacityGb : null
    const diskType = isComputer ? input.diskType || null : null
    const operatingSystem = isComputer ? input.operatingSystem || null : null
    if (id) {
      const result = this.db.prepare(`UPDATE equipment SET asset_tag = ?, person_id = ?, device_type = ?, laptop_brand = ?, serial_number = ?,
        purchase_date = ?, supplier = ?, purchase_price = ?, warranty_expiry_date = ?,
        ip_address = ?, processor = ?, memory_gb = ?, graphics_card = ?, disk_capacity_gb = ?, disk_type = ?,
        operating_system = ?, maintenance_done = ?, last_maintenance_date = ?, status = ?, notes = ?, sync_updated_at = datetime('now') WHERE id = ?`)
        .run(assetTag, input.personId || null, input.deviceType, laptopBrand, serialNumber, purchaseDate, clean(input.supplier), purchasePrice,
          warrantyExpiryDate, clean(input.ipAddress), processor, finalMemoryGb,
          graphicsCard, finalDiskCapacityGb, diskType, operatingSystem,
          input.maintenanceDone ? 1 : 0, lastMaintenanceDate, input.status, clean(input.notes), id)
      if (!result.changes) throw new Error('No se encontró el equipo.')
      return this.listEquipment('').find((equipment) => equipment.id === id)!
    }
    const result = this.db.prepare(`INSERT INTO equipment
      (asset_tag, person_id, device_type, laptop_brand, serial_number, purchase_date, supplier, purchase_price, warranty_expiry_date,
       ip_address, processor, memory_gb, graphics_card, disk_capacity_gb, disk_type,
       operating_system, maintenance_done, last_maintenance_date, status, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)` )
      .run(assetTag, input.personId || null, input.deviceType, laptopBrand, serialNumber, purchaseDate, clean(input.supplier),
        purchasePrice, warrantyExpiryDate, clean(input.ipAddress), processor, finalMemoryGb,
        graphicsCard, finalDiskCapacityGb, diskType, operatingSystem,
        input.maintenanceDone ? 1 : 0, lastMaintenanceDate, input.status, clean(input.notes))
    return this.listEquipment('').find((equipment) => equipment.id === Number(result.lastInsertRowid))!
  }

  deleteEquipment(id: number): void {
    this.queueSyncDelete('equipment', id)
    const result = this.db.prepare('DELETE FROM equipment WHERE id = ?').run(id)
    if (!result.changes) throw new Error('No se encontró el equipo.')
  }

  listMaintenanceRecords(search = ''): MaintenanceRecord[] {
    const term = `%${search.trim()}%`
    return this.db.prepare(`SELECT m.id, m.equipment_id AS equipmentId, e.asset_tag AS assetTag,
      m.maintenance_date AS maintenanceDate, m.maintenance_type AS maintenanceType, m.technician,
      m.description, m.cost, m.next_maintenance_date AS nextMaintenanceDate, m.created_at AS createdAt
      FROM maintenance_records m
      LEFT JOIN equipment e ON e.id = m.equipment_id AND e.sync_deleted = 0
      WHERE m.sync_deleted = 0 AND (e.asset_tag LIKE ? OR m.technician LIKE ? OR m.description LIKE ? OR m.maintenance_type LIKE ?)
      ORDER BY m.maintenance_date DESC, m.created_at DESC
    `).all(term, term, term, term) as MaintenanceRecord[]
  }

  saveMaintenanceRecord(input: MaintenanceRecordInput, id?: number): MaintenanceRecord {
    const maintenanceDate = requiredDate(input.maintenanceDate, 'La fecha del mantenimiento es obligatoria y debe ser válida.')
    const nextMaintenanceDate = optionalDate(input.nextMaintenanceDate, 'La fecha del próximo mantenimiento no es válida.')
    if (!['Preventivo', 'Correctivo'].includes(input.maintenanceType)) throw new Error('El tipo de mantenimiento seleccionado no es válido.')
    const description = required(input.description, 'Describe el trabajo realizado.')
    const cost = optionalAmount(input.cost, 'El costo debe ser igual o mayor que cero.')
    if (!this.db.prepare('SELECT id FROM equipment WHERE id = ? AND sync_deleted = 0').get(input.equipmentId)) {
      throw new Error('Selecciona un equipo vigente.')
    }
    if (id) {
      const result = this.db.prepare(`UPDATE maintenance_records SET equipment_id = ?, maintenance_date = ?,
        maintenance_type = ?, technician = ?, description = ?, cost = ?, next_maintenance_date = ?,
        sync_updated_at = datetime('now') WHERE id = ? AND sync_deleted = 0`)
        .run(input.equipmentId, maintenanceDate, input.maintenanceType, clean(input.technician), description, cost, nextMaintenanceDate, id)
      if (!result.changes) throw new Error('No se encontró el registro de mantenimiento.')
    } else {
      this.db.prepare(`INSERT INTO maintenance_records
        (equipment_id, maintenance_date, maintenance_type, technician, description, cost, next_maintenance_date)
        VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(input.equipmentId, maintenanceDate, input.maintenanceType, clean(input.technician), description, cost, nextMaintenanceDate)
    }
    const recordId = id ?? Number(this.db.prepare<{ id: number }>('SELECT last_insert_rowid() AS id').get()?.id)
    const saved = this.listMaintenanceRecords().find((record) => record.id === recordId)
    if (!saved) throw new Error('No se pudo recuperar el registro de mantenimiento guardado.')
    return saved
  }

  deleteMaintenanceRecord(id: number): void {
    this.queueSyncDelete('maintenance_records', id)
    const result = this.db.prepare('DELETE FROM maintenance_records WHERE id = ?').run(id)
    if (!result.changes) throw new Error('No se encontró el registro de mantenimiento.')
  }

  listComponents(search = ''): InventoryComponent[] {
    const term = `%${search.trim()}%`
    return this.db.prepare(`
      SELECT c.id, c.name, c.category, c.brand, c.model, c.serial_number AS serialNumber,
        c.equipment_id AS equipmentId, e.asset_tag AS assetTag, c.created_at AS createdAt
      FROM components c LEFT JOIN equipment e ON e.id = c.equipment_id AND e.sync_deleted = 0
      WHERE c.sync_deleted = 0 AND (c.name LIKE ? OR c.category LIKE ? OR c.serial_number LIKE ? OR e.asset_tag LIKE ?)
      ORDER BY c.name COLLATE NOCASE
    `).all(term, term, term, term) as InventoryComponent[]
  }

  saveComponent(input: ComponentInput, id?: number): InventoryComponent {
    const name = required(input.name, 'El nombre del componente es obligatorio.')
    const category = required(input.category, 'La categoría es obligatoria.')
    if (input.equipmentId && !this.db.prepare('SELECT id FROM equipment WHERE id = ? AND sync_deleted = 0').get(input.equipmentId)) throw new Error('El equipo seleccionado ya no existe.')
    if (id) {
      const result = this.db.prepare('UPDATE components SET name = ?, category = ?, brand = ?, model = ?, serial_number = ?, equipment_id = ?, sync_updated_at = datetime(\'now\') WHERE id = ?')
        .run(name, category, clean(input.brand), clean(input.model), clean(input.serialNumber), input.equipmentId || null, id)
      if (!result.changes) throw new Error('No se encontró el componente.')
    } else {
      this.db.prepare('INSERT INTO components (name, category, brand, model, serial_number, equipment_id) VALUES (?, ?, ?, ?, ?, ?)')
        .run(name, category, clean(input.brand), clean(input.model), clean(input.serialNumber), input.equipmentId || null)
    }
    const component = this.listComponents('').find((item) => item.id === (id ?? Number(this.db.prepare<{ id: number }>('SELECT last_insert_rowid() AS id').get()?.id)))
    if (!component) throw new Error('No se pudo recuperar el componente guardado.')
    return component
  }

  deleteComponent(id: number): void {
    this.queueSyncDelete('components', id)
    const result = this.db.prepare('DELETE FROM components WHERE id = ?').run(id)
    if (!result.changes) throw new Error('No se encontró el componente.')
  }

  listAreas(): Area[] {
    return this.db.prepare('SELECT id, name, created_at AS createdAt FROM areas WHERE sync_deleted = 0 ORDER BY name COLLATE NOCASE').all() as Area[]
  }

  saveArea(value: string, id?: number): Area {
    const name = required(value, 'El nombre del área es obligatorio.')
    if (id) {
      const result = this.db.prepare('UPDATE areas SET name = ?, sync_updated_at = datetime(\'now\') WHERE id = ?').run(name, id)
      if (!result.changes) throw new Error('No se encontró el área.')
    } else {
      this.db.prepare('INSERT INTO areas (name) VALUES (?)').run(name)
    }
    const area = this.listAreas().find((item) => item.id === (id ?? Number(this.db.prepare<{ id: number }>('SELECT last_insert_rowid() AS id').get()?.id)))
    if (!area) throw new Error('No se pudo recuperar el área guardada.')
    return area
  }

  deleteArea(id: number): void {
    this.queueSyncDelete('areas', id)
    const result = this.db.prepare('DELETE FROM areas WHERE id = ?').run(id)
    if (!result.changes) throw new Error('No se encontró el área.')
  }

  listPasswords(search = '', decrypt: (value: string) => string = (value) => value): PasswordEntry[] {
    const term = `%${search.trim()}%`
    const rows = this.db.prepare(`
      SELECT id, title, username, password_ciphertext AS passwordCiphertext, url, notes,
        created_at AS createdAt, updated_at AS updatedAt
      FROM passwords
      WHERE title LIKE ? OR username LIKE ? OR url LIKE ? OR notes LIKE ?
      ORDER BY title COLLATE NOCASE
    `).all(term, term, term, term) as (Omit<PasswordEntry, 'password'> & { passwordCiphertext: string })[]
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      username: row.username,
      password: decrypt(row.passwordCiphertext),
      url: row.url,
      notes: row.notes,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }))
  }

  savePassword(input: PasswordInput, id?: number, encrypt: (value: string) => string = (value) => value): PasswordEntry {
    const title = required(input.title, 'El título de la contraseña es obligatorio.')
    const password = required(input.password, 'La contraseña es obligatoria.')
    const ciphertext = encrypt(password)
    if (id) {
      const result = this.db.prepare(`
        UPDATE passwords SET title = ?, username = ?, password_ciphertext = ?, url = ?, notes = ?, updated_at = datetime('now')
        WHERE id = ?
      `).run(title, clean(input.username), ciphertext, clean(input.url), clean(input.notes), id)
      if (!result.changes) throw new Error('No se encontró la contraseña.')
    } else {
      this.db.prepare(`
        INSERT INTO passwords (title, username, password_ciphertext, url, notes)
        VALUES (?, ?, ?, ?, ?)
      `).run(title, clean(input.username), ciphertext, clean(input.url), clean(input.notes))
    }
    const passwordId = id ?? Number(this.db.prepare<{ id: number }>('SELECT last_insert_rowid() AS id').get()?.id)
    const saved = this.listPasswords('', (value) => value).find((item) => item.id === passwordId)
    if (!saved) throw new Error('No se pudo recuperar la contraseña guardada.')
    saved.password = password
    return saved
  }

  deletePassword(id: number): void {
    const result = this.db.prepare('DELETE FROM passwords WHERE id = ?').run(id)
    if (!result.changes) throw new Error('No se encontró la contraseña.')
  }

  listPendingNotes(search = ''): PendingNote[] {
    const term = `%${search.trim()}%`
    const rows = this.db.prepare(`
      SELECT id, title, content, completed, created_at AS createdAt, updated_at AS updatedAt
      FROM pending_notes
      WHERE sync_deleted = 0 AND (title LIKE ? OR content LIKE ?)
      ORDER BY completed ASC, updated_at DESC, created_at DESC
    `).all(term, term) as (Omit<PendingNote, 'completed'> & { completed: number })[]
    return rows.map((row) => ({ ...row, completed: Boolean(row.completed) }))
  }

  savePendingNote(input: PendingNoteInput, id?: number): PendingNote {
    const title = required(input.title, 'El título de la nota es obligatorio.')
    if (id) {
      const result = this.db.prepare(`
        UPDATE pending_notes SET title = ?, content = ?, completed = ?, updated_at = datetime('now'), sync_updated_at = datetime('now')
        WHERE id = ?
      `).run(title, clean(input.content), input.completed ? 1 : 0, id)
      if (!result.changes) throw new Error('No se encontró la nota.')
    } else {
      this.db.prepare('INSERT INTO pending_notes (title, content, completed) VALUES (?, ?, ?)')
        .run(title, clean(input.content), input.completed ? 1 : 0)
    }
    const noteId = id ?? Number(this.db.prepare<{ id: number }>('SELECT last_insert_rowid() AS id').get()?.id)
    const note = this.listPendingNotes().find((item) => item.id === noteId)
    if (!note) throw new Error('No se pudo recuperar la nota guardada.')
    return note
  }

  deletePendingNote(id: number): void {
    this.queueSyncDelete('pending_notes', id)
    const result = this.db.prepare('DELETE FROM pending_notes WHERE id = ?').run(id)
    if (!result.changes) throw new Error('No se encontró la nota.')
  }
}

interface SyncRow {
  [key: string]: unknown
  id?: unknown
  syncId?: unknown
  syncUpdatedAt?: unknown
  syncDeleted?: unknown
  deleted_at?: unknown
  updated_at?: unknown
  created_at?: unknown
}

function clean(value: string | null | undefined): string {
  return value?.trim() ?? ''
}

function required(value: string, message: string): string {
  const result = clean(value)
  if (!result) throw new Error(message)
  return result
}

function requiredDate(value: string, message: string): string {
  const result = optionalDate(value, message)
  if (!result) throw new Error(message)
  return result
}

function optionalDate(value: string | null | undefined, message: string): string | null {
  const result = clean(value)
  if (!result) return null
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result)) throw new Error(message)
  const [year, month, day] = result.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) throw new Error(message)
  return result
}

function optionalAmount(value: number | null | undefined, message: string): number | null {
  if (value === null || value === undefined) return null
  const result = Number(value)
  if (!Number.isFinite(result) || result < 0) throw new Error(message)
  return result
}
