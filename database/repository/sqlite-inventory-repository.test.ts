import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import initSqlJs from 'sql.js'
import { afterEach, describe, expect, it } from 'vitest'
import { SqliteInventoryRepository } from './sqlite-inventory-repository'

const temporaryFolders: string[] = []

afterEach(() => {
  for (const folder of temporaryFolders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

describe('SQLite local repository', () => {
  it('applies the ordered schema migration once and leaves a new database empty', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'inventory-migration-test-'))
    temporaryFolders.push(folder)
    const path = join(folder, 'inventory.sqlite')

    let repository = await SqliteInventoryRepository.open(path)
    expect(repository.dashboard()).toMatchObject({
      peopleCount: 0, equipmentCount: 0, componentCount: 0, unassignedEquipment: 0,
    })
    repository.close()

    const SQL = await initSqlJs({ locateFile: (file) => join(dirname(require.resolve('sql.js')), file) })
    let database = new SQL.Database(readFileSync(path))
    expect(database.exec('SELECT id FROM schema_migrations')).toEqual([{
      columns: ['id'],
      values: [['001-initial-schema'], ['002-equipment-specifications'], ['003-equipment-maintenance'], ['004-password-manager'], ['005-pending-notes'], ['006-equipment-device-types'], ['007-sync-metadata'], ['008-equipment-ip-address'], ['009-equipment-serial-number'], ['010-purchase-and-maintenance-history']],
    }])
    expect(database.exec(`
      SELECT
        (SELECT COUNT(*) FROM areas) AS areas,
        (SELECT COUNT(*) FROM people) AS people,
        (SELECT COUNT(*) FROM equipment) AS equipment,
        (SELECT COUNT(*) FROM components) AS components,
        (SELECT COUNT(*) FROM maintenance_records) AS maintenance_records
    `)[0].values).toEqual([[0, 0, 0, 0, 0]])
    database.close()

    repository = await SqliteInventoryRepository.open(path)
    repository.close()
    database = new SQL.Database(readFileSync(path))
    expect(database.exec('SELECT id FROM schema_migrations')).toEqual([{
      columns: ['id'],
      values: [['001-initial-schema'], ['002-equipment-specifications'], ['003-equipment-maintenance'], ['004-password-manager'], ['005-pending-notes'], ['006-equipment-device-types'], ['007-sync-metadata'], ['008-equipment-ip-address'], ['009-equipment-serial-number'], ['010-purchase-and-maintenance-history']],
    }])
    database.close()
  })

  it('persists people, equipment, components and summary data without seeded records', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'inventory-test-'))
    temporaryFolders.push(folder)
    const path = join(folder, 'inventory.sqlite')
    let repository = await SqliteInventoryRepository.open(path)

    expect(repository.dashboard()).toMatchObject({
      peopleCount: 0, equipmentCount: 0, componentCount: 0, unassignedEquipment: 0, recentPeople: [],
    })
    const area = repository.saveArea('Finanzas')
    const person = repository.savePerson({ name: 'Mariana López', email: 'mariana@example.test', phone: '', areaId: area.id, status: 'Activo' })
    const device = repository.saveEquipment({
      assetTag: 'FIN-042', personId: person.id, deviceType: 'Laptop', laptopBrand: 'Lenovo',
      purchaseDate: '2026-01-15', supplier: 'TecnoCentro', purchasePrice: 18500, warrantyExpiryDate: '2027-01-15',
      ipAddress: '192.168.1.42',
      processor: 'Intel Core i5', memoryGb: 16, graphicsCard: 'Intel Iris Xe',
      diskCapacityGb: 512, diskType: 'SSD', status: 'Operativo', notes: '',
      operatingSystem: 'Windows 11', maintenanceDone: true, lastMaintenanceDate: '2026-11-20',
    })
    repository.saveComponent({ name: 'Memoria', category: 'RAM', brand: 'Kingston', model: '16 GB', serialNumber: 'SN-1', equipmentId: device.id })

    expect(repository.listPeople('mariana')[0]).toMatchObject({ name: 'Mariana López', areaName: 'Finanzas', assetTag: 'FIN-042' })
    expect(repository.listComponents('SN-1')[0]).toMatchObject({ name: 'Memoria', assetTag: 'FIN-042' })
    expect(repository.dashboard()).toMatchObject({
      peopleCount: 1, equipmentCount: 1, componentCount: 1, unassignedEquipment: 0,
      recentPeople: [{ id: person.id, name: 'Mariana López', areaName: 'Finanzas', equipmentId: device.id, assetTag: 'FIN-042' }],
    })
    repository.close()

    repository = await SqliteInventoryRepository.open(path)
    expect(repository.listEquipment()[0]).toMatchObject({
      assetTag: 'FIN-042', personName: 'Mariana López', componentCount: 1,
      ipAddress: '192.168.1.42',
      deviceType: 'Laptop', laptopBrand: 'Lenovo', graphicsCard: 'Intel Iris Xe', diskCapacityGb: 512, diskType: 'SSD',
      purchaseDate: '2026-01-15', supplier: 'TecnoCentro', purchasePrice: 18500, warrantyExpiryDate: '2027-01-15',
      operatingSystem: 'Windows 11', maintenanceDone: true, lastMaintenanceDate: '2026-11-20',
    })

    expect(repository.listEquipment('192.168.1.42')).toHaveLength(1)
    repository.close()
  })

  it('stores purchase data and a maintenance history that remains after equipment removal', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'inventory-maintenance-history-test-'))
    temporaryFolders.push(folder)
    const repository = await SqliteInventoryRepository.open(join(folder, 'inventory.sqlite'))
    const equipment = repository.saveEquipment({
      assetTag: 'OPS-004', personId: null, deviceType: 'Escritorio', laptopBrand: '', serialNumber: '',
      purchaseDate: '2026-02-01', supplier: 'Proveedor Uno', purchasePrice: 9500, warrantyExpiryDate: '2027-02-01',
      ipAddress: '', processor: '', memoryGb: null, graphicsCard: '', diskCapacityGb: null, diskType: null,
      operatingSystem: null, maintenanceDone: false, lastMaintenanceDate: null, status: 'Operativo', notes: '',
    })
    const record = repository.saveMaintenanceRecord({
      equipmentId: equipment.id, maintenanceDate: '2026-06-15', maintenanceType: 'Preventivo',
      technician: 'Ana', description: 'Limpieza y revisión general', cost: 450, nextMaintenanceDate: '2026-12-15',
    })

    expect(repository.listEquipment('Proveedor Uno')).toMatchObject([{
      assetTag: 'OPS-004', purchaseDate: '2026-02-01', purchasePrice: 9500, warrantyExpiryDate: '2027-02-01',
    }])
    expect(repository.listMaintenanceRecords('Ana')).toMatchObject([{
      id: record.id, assetTag: 'OPS-004', maintenanceType: 'Preventivo', cost: 450,
    }])
    expect(repository.syncSnapshot().maintenanceRecords).toMatchObject([{
      syncId: expect.any(String), equipmentSyncId: expect.any(String), description: 'Limpieza y revisión general',
    }])
    expect(() => repository.saveMaintenanceRecord({
      equipmentId: equipment.id, maintenanceDate: '2026-02-30', maintenanceType: 'Correctivo',
      technician: '', description: 'Prueba', cost: null, nextMaintenanceDate: null,
    })).toThrow('La fecha del mantenimiento es obligatoria')

    repository.deleteEquipment(equipment.id)
    expect(repository.listMaintenanceRecords()).toMatchObject([{ id: record.id, equipmentId: null, assetTag: null }])
    repository.close()
  })

  it('merges maintenance records received from the shared workspace', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'inventory-maintenance-sync-test-'))
    temporaryFolders.push(folder)
    const repository = await SqliteInventoryRepository.open(join(folder, 'inventory.sqlite'))
    const equipment = repository.saveEquipment({
      assetTag: 'OPS-005', personId: null, deviceType: 'Laptop', laptopBrand: 'Lenovo', serialNumber: '',
      ipAddress: '', processor: '', memoryGb: null, graphicsCard: '', diskCapacityGb: null, diskType: null,
      operatingSystem: null, maintenanceDone: false, lastMaintenanceDate: null, status: 'Operativo', notes: '',
    })
    const equipmentSyncId = String(repository.syncSnapshot().equipment[0].syncId)
    repository.mergeRemote('maintenanceRecords', [{
      id: 'shared-maintenance-id', equipment_id: equipmentSyncId, maintenance_date: '2026-07-12',
      maintenance_type: 'Correctivo', technician: 'Luis', description: 'Cambio de teclado',
      cost: 300, next_maintenance_date: null, created_at: '2026-07-12T10:00:00.000Z',
      updated_at: '2026-07-12T10:00:00.000Z', deleted_at: null,
    }])

    expect(repository.listMaintenanceRecords()).toMatchObject([{
      equipmentId: equipment.id, assetTag: 'OPS-005', maintenanceType: 'Correctivo', description: 'Cambio de teclado',
    }])
    repository.close()
  })

  it('renews a colliding sync ID without breaking local relationships', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'inventory-sync-id-test-'))
    temporaryFolders.push(folder)
    const repository = await SqliteInventoryRepository.open(join(folder, 'inventory.sqlite'))
    const area = repository.saveArea('Finanzas')
    repository.savePerson({ name: 'Mariana López', email: '', phone: '', areaId: area.id, status: 'Activo' })
    const originalId = String(repository.syncSnapshot().areas[0].syncId)

    const replacementId = repository.regenerateSyncId('areas', originalId)
    const snapshot = repository.syncSnapshot()

    expect(replacementId).not.toBe(originalId)
    expect(snapshot.areas[0].syncId).toBe(replacementId)
    expect(snapshot.people[0].areaSyncId).toBe(replacementId)
    expect(repository.listPeople()[0].areaName).toBe('Finanzas')
    expect(() => repository.regenerateSyncId('areas', 'missing-id')).toThrow('No se encontró el registro local')
    repository.close()
  })

  it('adopts a shared area ID while preserving its assigned people', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'inventory-area-sync-test-'))
    temporaryFolders.push(folder)
    const repository = await SqliteInventoryRepository.open(join(folder, 'inventory.sqlite'))
    const area = repository.saveArea('Contabilidad')
    repository.savePerson({ name: 'Mariana López', email: '', phone: '', areaId: area.id, status: 'Activo' })
    const localSyncId = String(repository.syncSnapshot().areas[0].syncId)
    const remoteSyncId = 'shared-contabilidad'
    const remoteUpdatedAt = new Date().toISOString()

    repository.adoptRemoteAreaSyncId(localSyncId, remoteSyncId)
    repository.mergeRemote('areas', [{
      id: remoteSyncId, name: 'Contabilidad', updated_at: remoteUpdatedAt, deleted_at: null,
    }])
    const snapshot = repository.syncSnapshot()

    expect(snapshot.areas).toHaveLength(1)
    expect(snapshot.areas[0]).toMatchObject({ syncId: remoteSyncId, name: 'Contabilidad' })
    expect(snapshot.people[0].areaSyncId).toBe(remoteSyncId)
    expect(repository.listPeople()[0]).toMatchObject({ name: 'Mariana López', areaName: 'Contabilidad' })
    repository.close()
  })

  it('does not adopt an area ID already used by another local area', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'inventory-area-sync-collision-test-'))
    temporaryFolders.push(folder)
    const repository = await SqliteInventoryRepository.open(join(folder, 'inventory.sqlite'))
    const localArea = repository.saveArea('Contabilidad')
    repository.mergeRemote('areas', [{
      id: 'shared-other-area', name: 'Finanzas', updated_at: new Date().toISOString(), deleted_at: null,
    }])
    const localSyncId = String(repository.syncSnapshot().areas.find((row) => row.name === 'Contabilidad')?.syncId)

    expect(() => repository.adoptRemoteAreaSyncId(localSyncId, 'shared-other-area'))
      .toThrow('el identificador compartido ya pertenece a otra área local')
    expect(repository.syncSnapshot().areas).toHaveLength(2)
    expect(repository.listAreas().find((area) => area.id === localArea.id)?.name).toBe('Contabilidad')
    repository.close()
  })

  it('adopts an identical shared equipment ID without breaking component links', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'inventory-equipment-sync-test-'))
    temporaryFolders.push(folder)
    const repository = await SqliteInventoryRepository.open(join(folder, 'inventory.sqlite'))
    const equipment = repository.saveEquipment({
      assetTag: 'TLM-POS', personId: null, deviceType: 'Laptop', laptopBrand: 'HP', ipAddress: '',
      processor: 'Intel Core i5', memoryGb: 12, graphicsCard: '', diskCapacityGb: 932, diskType: 'SSD',
      operatingSystem: 'Windows 11', maintenanceDone: false, lastMaintenanceDate: null,
      status: 'Operativo', notes: '',
    })
    repository.saveComponent({
      name: 'Memoria', category: 'RAM', brand: 'Kingston', model: '12 GB', serialNumber: 'RAM-1',
      equipmentId: equipment.id,
    })
    const localSyncId = String(repository.syncSnapshot().equipment[0].syncId)
    const remoteSyncId = 'shared-tlm-pos'
    const remoteUpdatedAt = new Date().toISOString()

    repository.adoptRemoteEquipmentSyncId(localSyncId, remoteSyncId, remoteUpdatedAt)
    const snapshot = repository.syncSnapshot()

    expect(snapshot.equipment[0]).toMatchObject({ syncId: remoteSyncId, assetTag: 'TLM-POS' })
    expect(snapshot.components[0].equipmentSyncId).toBe(remoteSyncId)
    expect(repository.listEquipment()).toHaveLength(1)
    expect(repository.listComponents()[0]).toMatchObject({ name: 'Memoria', assetTag: 'TLM-POS' })
    repository.close()
  })

  it('merges duplicate people, remaps their equipment, and adopts the shared person ID', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'inventory-people-merge-test-'))
    temporaryFolders.push(folder)
    const repository = await SqliteInventoryRepository.open(join(folder, 'inventory.sqlite'))
    const area = repository.saveArea('Finanzas')
    const keptPerson = repository.savePerson({
      name: 'Mariana López', email: 'mariana@example.test', phone: '5550102030', areaId: area.id, status: 'Activo',
    })
    const duplicatePerson = repository.savePerson({
      name: 'Mariana López', email: 'mariana@example.test', phone: '5550102030', areaId: area.id, status: 'Activo',
    })
    const equipment = repository.saveEquipment({
      assetTag: 'FIN-042', personId: duplicatePerson.id, deviceType: 'Laptop', laptopBrand: 'Lenovo',
      ipAddress: '', processor: '', memoryGb: null, graphicsCard: '', diskCapacityGb: null, diskType: null,
      operatingSystem: null, maintenanceDone: false, lastMaintenanceDate: null, status: 'Operativo', notes: '',
    })
    const duplicateSyncId = String(repository.syncSnapshot().people.find((row) => row.id === duplicatePerson.id)?.syncId)
    const updatedAt = new Date().toISOString()

    repository.mergeDuplicatePeople(keptPerson.id, [duplicatePerson.id], 'shared-mariana', 'Inactivo', updatedAt)

    const snapshot = repository.syncSnapshot()
    expect(snapshot.people).toHaveLength(1)
    expect(snapshot.people[0]).toMatchObject({ syncId: 'shared-mariana', status: 'Inactivo' })
    expect(snapshot.people.some((row) => row.syncId === duplicateSyncId)).toBe(false)
    expect(repository.listEquipment()).toHaveLength(1)
    expect(repository.listEquipment()[0]).toMatchObject({ id: equipment.id, personId: keptPerson.id, personName: 'Mariana López' })
    repository.close()
  })

  it('does not adopt an equipment ID already used by another local device', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'inventory-equipment-sync-collision-test-'))
    temporaryFolders.push(folder)
    const repository = await SqliteInventoryRepository.open(join(folder, 'inventory.sqlite'))
    const localEquipment = repository.saveEquipment({
      assetTag: 'TLM-POS', personId: null, deviceType: 'Laptop', laptopBrand: 'HP', ipAddress: '',
      processor: '', memoryGb: null, graphicsCard: '', diskCapacityGb: null, diskType: null,
      operatingSystem: null, maintenanceDone: false, lastMaintenanceDate: null,
      status: 'Operativo', notes: '',
    })
    const remoteUpdatedAt = new Date().toISOString()
    repository.mergeRemote('equipment', [{
      id: 'shared-other-device', asset_tag: 'OTHER-01', person_id: null, device_type: 'Monitor',
      laptop_brand: '', ip_address: '', processor: '', memory_gb: null, graphics_card: '',
      disk_capacity_gb: null, disk_type: null, operating_system: null, maintenance_done: false,
      last_maintenance_date: null, status: 'Operativo', notes: '',
      updated_at: remoteUpdatedAt, deleted_at: null,
    }])
    const localSyncId = String(repository.syncSnapshot().equipment.find((row) => row.assetTag === 'TLM-POS')?.syncId)
    const remoteEquipment = repository.syncSnapshot().equipment.find((row) => row.syncId === 'shared-other-device')
    expect(remoteEquipment?.syncUpdatedAt).toBe(remoteUpdatedAt)

    expect(() => repository.adoptRemoteEquipmentSyncId(localSyncId, 'shared-other-device', new Date().toISOString()))
      .toThrow('el identificador compartido ya pertenece a otro equipo local')
    expect(repository.listEquipment()).toHaveLength(2)
    expect(repository.listEquipment().find((row) => row.id === localEquipment.id)?.assetTag).toBe('TLM-POS')
    repository.close()
  })

  it('renames only the local equipment identifier when resolving a distinct-device collision', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'inventory-equipment-rename-test-'))
    temporaryFolders.push(folder)
    const repository = await SqliteInventoryRepository.open(join(folder, 'inventory.sqlite'))
    const equipment = repository.saveEquipment({
      assetTag: 'TLM-POS', personId: null, deviceType: 'Laptop', laptopBrand: 'HP', ipAddress: '192.168.1.12',
      processor: 'Intel Core i5', memoryGb: 16, graphicsCard: '', diskCapacityGb: 512, diskType: 'SSD',
      operatingSystem: 'Windows 11', maintenanceDone: true, lastMaintenanceDate: '2025-02-01',
      status: 'Operativo', notes: '',
    })
    repository.saveEquipment({
      assetTag: 'USED-01', personId: null, deviceType: 'Monitor', laptopBrand: '', ipAddress: '',
      processor: '', memoryGb: null, graphicsCard: '', diskCapacityGb: null, diskType: null,
      operatingSystem: null, maintenanceDone: false, lastMaintenanceDate: null,
      status: 'Operativo', notes: '',
    })
    const syncId = String(repository.syncSnapshot().equipment.find((row) => row.assetTag === equipment.assetTag)?.syncId)

    repository.renameEquipmentAssetTag(equipment.id, syncId, 'TLM-POS-2')

    expect(repository.listEquipment()).toHaveLength(2)
    expect(repository.listEquipment().find((row) => row.id === equipment.id)).toMatchObject({
      assetTag: 'TLM-POS-2', memoryGb: 16, maintenanceDone: true, lastMaintenanceDate: '2025-02-01',
    })
    expect(() => repository.renameEquipmentAssetTag(equipment.id, syncId, '   '))
      .toThrow('El identificador del equipo es obligatorio')
    expect(() => repository.renameEquipmentAssetTag(equipment.id, syncId, 'USED-01'))
      .toThrow('ya está asignado a otro equipo local')
    repository.close()
  })

  it('stores monitor details inside desktop equipment and preserves legacy monitor records', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'inventory-device-types-test-'))
    temporaryFolders.push(folder)
    const repository = await SqliteInventoryRepository.open(join(folder, 'inventory.sqlite'))

    const printer = repository.saveEquipment({
      assetTag: 'IMP-001',       personId: null, deviceType: 'Impresora', laptopBrand: 'Epson', ipAddress: '',
      processor: '', memoryGb: null, graphicsCard: '', diskCapacityGb: null, diskType: null,
      operatingSystem: null, maintenanceDone: false, lastMaintenanceDate: null,
      status: 'Operativo', notes: 'Red',
    })
    const desktop = repository.saveEquipment({
      assetTag: 'PC-001', personId: null, deviceType: 'Escritorio', laptopBrand: 'LG', serialNumber: 'LG-SN-100',
      ipAddress: '', processor: 'Intel Core i5', memoryGb: 16, graphicsCard: '', diskCapacityGb: 512, diskType: 'SSD',
      operatingSystem: 'Windows 11', maintenanceDone: false, lastMaintenanceDate: null,
      status: 'Operativo', notes: '',
    })
    const monitor = repository.saveEquipment({
      assetTag: 'MON-001',       personId: null, deviceType: 'Monitor', laptopBrand: 'Dell', serialNumber: 'DELL-SN-042', ipAddress: '',
      processor: '', memoryGb: null, graphicsCard: '', diskCapacityGb: null, diskType: null,
      operatingSystem: null, maintenanceDone: false, lastMaintenanceDate: null,
      status: 'Operativo', notes: '',
    })

    expect(printer).toMatchObject({ deviceType: 'Impresora', laptopBrand: 'Epson', processor: '', memoryGb: null })
    expect(desktop).toMatchObject({ deviceType: 'Escritorio', laptopBrand: 'LG', serialNumber: 'LG-SN-100', memoryGb: 16 })
    expect(monitor).toMatchObject({ deviceType: 'Monitor', laptopBrand: 'Dell', serialNumber: 'DELL-SN-042', operatingSystem: null })
    expect(repository.listEquipment('LG-SN-100')).toMatchObject([{ assetTag: 'PC-001', serialNumber: 'LG-SN-100' }])
    expect(repository.listEquipment('DELL-SN-042')).toMatchObject([{ assetTag: 'MON-001', serialNumber: 'DELL-SN-042' }])
    expect(repository.dashboard()).toMatchObject({
      equipmentCount: 3,
      equipmentStatusCounts: { Operativo: 3, Mantenimiento: 0, Baja: 0 },
      equipmentTypeCounts: [
        { deviceType: 'Escritorio', count: 1 },
        { deviceType: 'Impresora', count: 1 },
        { deviceType: 'Monitor', count: 1 },
      ],
    })
    repository.close()
  })

  it('rejects duplicate identifiers and allows multiple peripherals for one person', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'inventory-test-'))
    temporaryFolders.push(folder)
    const repository = await SqliteInventoryRepository.open(join(folder, 'inventory.sqlite'))
    const person = repository.savePerson({ name: 'Carlos Herrera', email: '', phone: '', areaId: null, status: 'Activo' })
    const equipmentInput = {
      personId: person.id, deviceType: 'Escritorio' as const, laptopBrand: '', ipAddress: '', processor: '', memoryGb: null,
      graphicsCard: '', diskCapacityGb: null, diskType: null, status: 'Operativo' as const, notes: '',
      operatingSystem: null, maintenanceDone: false, lastMaintenanceDate: null,
    }
    const device = repository.saveEquipment({ ...equipmentInput, assetTag: 'SIS-011' })
    expect(() => repository.saveEquipment({ ...equipmentInput, assetTag: 'SIS-014', deviceType: 'Laptop', laptopBrand: '' })).toThrow('La marca de la laptop es obligatoria.')
    expect(repository.saveEquipment({ ...equipmentInput, assetTag: 'SIS-012', deviceType: 'Escritorio' }).assetTag).toBe('SIS-012')
    expect(() => repository.saveEquipment({ ...equipmentInput, assetTag: device.assetTag, personId: null })).toThrow()
    expect(() => repository.saveEquipment({ ...equipmentInput, assetTag: 'SIS-013', diskCapacityGb: -1 })).toThrow('La capacidad del disco debe ser un número entero igual o mayor que cero.')
    repository.close()
  })
})
