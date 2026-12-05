import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { SqliteInventoryRepository } from '../../database/repository/sqlite-inventory-repository'
import { registerInventoryHandlers } from './inventory-ipc'

type Handler = (...args: any[]) => unknown
const temporaryFolders: string[] = []

afterEach(() => {
  for (const folder of temporaryFolders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

describe('Inventory IPC handlers against the local SQLite repository', () => {
  it('requests automatic sync after successful shared-data changes only', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'inventory-ipc-sync-test-'))
    temporaryFolders.push(folder)
    const repository = await SqliteInventoryRepository.open(join(folder, 'inventory.sqlite'))
    const handlers = new Map<string, Handler>()
    let syncRequests = 0
    registerInventoryHandlers({
      handle: (channel, listener) => { handlers.set(channel, listener) },
    }, repository, undefined, () => { syncRequests += 1 })
    const invoke = async (channel: string, ...args: unknown[]) => {
      const handler = handlers.get(channel)
      if (!handler) throw new Error(`IPC no registrado: ${channel}`)
      return handler({}, ...args)
    }

    await invoke('areas:list')
    expect(syncRequests).toBe(0)
    const area = await invoke('areas:save', 'Operaciones') as { id: number }
    expect(syncRequests).toBe(1)
    await expect(invoke('areas:save', '  ')).rejects.toThrow()
    expect(syncRequests).toBe(1)
    await invoke('areas:delete', area.id)
    expect(syncRequests).toBe(2)
    repository.close()
  })

  it('registers and exercises every channel with persisted CRUD, search, validation, and foreign-key behavior', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'inventory-ipc-test-'))
    temporaryFolders.push(folder)
    const databasePath = join(folder, 'inventory.sqlite')
    const repository = await SqliteInventoryRepository.open(databasePath)
    const handlers = new Map<string, Handler>()
    registerInventoryHandlers({
      handle: (channel, listener) => { handlers.set(channel, listener) },
    }, repository)
    const invoke = async (channel: string, ...args: unknown[]) => {
      const handler = handlers.get(channel)
      if (!handler) throw new Error(`IPC no registrado: ${channel}`)
      return handler({}, ...args)
    }

    expect([...handlers.keys()].sort()).toEqual([
      'areas:delete', 'areas:list', 'areas:save',
      'components:delete', 'components:list', 'components:save',
      'dashboard:summary',
      'equipment:delete', 'equipment:list', 'equipment:save',
      'maintenance:delete', 'maintenance:list', 'maintenance:save',
      'passwords:delete', 'passwords:list', 'passwords:save',
      'pendingNotes:delete', 'pendingNotes:list', 'pendingNotes:save',
      'people:delete', 'people:list', 'people:save',
    ])
    expect(await invoke('dashboard:summary')).toMatchObject({
      peopleCount: 0, equipmentCount: 0, componentCount: 0, unassignedEquipment: 0,
    })

    const area = await invoke('areas:save', 'Operaciones') as { id: number; name: string }
    await invoke('areas:save', 'Operaciones y soporte', area.id)
    expect(await invoke('areas:list')).toMatchObject([{ id: area.id, name: 'Operaciones y soporte' }])

    const person = await invoke('people:save', {
      name: 'Lucía Torres', email: 'lucia@example.test', phone: '5550101', areaId: area.id, status: 'Activo',
    }) as { id: number }
    await invoke('people:save', {
      name: 'Lucía Torres', email: 'lucia@example.test', phone: '5550102', areaId: area.id, status: 'Activo',
    }, person.id)
    expect(await invoke('people:list', 'Lucía')).toMatchObject([{ id: person.id, phone: '5550102', areaName: 'Operaciones y soporte' }])
    await expect(invoke('people:save', { name: '  ', email: '', phone: '', areaId: null, status: 'Activo' })).rejects.toThrow()

    const equipment = await invoke('equipment:save', {
      assetTag: 'OPS-001', personId: person.id, deviceType: 'Escritorio', laptopBrand: '', ipAddress: '10.0.0.15',
      purchaseDate: '2026-03-10', supplier: 'Compra local', purchasePrice: 12500, warrantyExpiryDate: '2027-03-10',
      processor: 'CPU inicial', memoryGb: 8, graphicsCard: '', diskCapacityGb: null, diskType: null,
      status: 'Operativo', notes: '',
      operatingSystem: 'Windows 10', maintenanceDone: false, lastMaintenanceDate: null,
    }) as { id: number }
    await invoke('equipment:save', {
      assetTag: 'OPS-001', personId: person.id, deviceType: 'Escritorio', laptopBrand: '', ipAddress: '10.0.0.16',
      purchaseDate: '2026-03-10', supplier: 'Compra actualizada', purchasePrice: 13000, warrantyExpiryDate: '2027-03-10',
      processor: 'CPU actualizado', memoryGb: 16, graphicsCard: '', diskCapacityGb: null, diskType: null,
      status: 'Operativo', notes: '',
      operatingSystem: 'Windows 11', maintenanceDone: true, lastMaintenanceDate: '2026-11-20',
    }, equipment.id)
    expect(await invoke('equipment:list', 'CPU actualizado')).toMatchObject([
      { id: equipment.id, personName: 'Lucía Torres', memoryGb: 16, ipAddress: '10.0.0.16', purchasePrice: 13000 },
    ])
    expect(await invoke('equipment:list', '10.0.0.16')).toHaveLength(1)
    expect(await invoke('equipment:list', 'Compra actualizada')).toHaveLength(1)

    const maintenance = await invoke('maintenance:save', {
      equipmentId: equipment.id, maintenanceDate: '2026-05-01', maintenanceType: 'Correctivo',
      technician: 'Luis', description: 'Cambio de fuente de poder', cost: 750, nextMaintenanceDate: null,
    }) as { id: number }
    expect(await invoke('maintenance:list', 'fuente')).toMatchObject([{
      id: maintenance.id, assetTag: 'OPS-001', maintenanceType: 'Correctivo', cost: 750,
    }])

    const component = await invoke('components:save', {
      name: 'Memoria', category: 'RAM', brand: 'Marca', model: '16 GB', serialNumber: 'SERIE-A', equipmentId: equipment.id,
    }) as { id: number }
    await invoke('components:save', {
      name: 'Memoria', category: 'RAM', brand: 'Marca nueva', model: '32 GB', serialNumber: 'SERIE-B', equipmentId: equipment.id,
    }, component.id)
    expect(await invoke('components:list', 'SERIE-B')).toMatchObject([
      { id: component.id, brand: 'Marca nueva', assetTag: 'OPS-001' },
    ])
    expect(await invoke('dashboard:summary')).toMatchObject({
      peopleCount: 1, equipmentCount: 1, componentCount: 1, unassignedEquipment: 0,
      maintenancePending: 0,
      equipmentStatusCounts: { Operativo: 1, Mantenimiento: 0, Baja: 0 },
      equipmentTypeCounts: [{ deviceType: 'Escritorio', count: 1 }],
      recentPeople: [{ id: person.id, name: 'Lucía Torres', equipmentId: equipment.id, assetTag: 'OPS-001' }],
    })

    await invoke('areas:delete', area.id)
    expect(await invoke('people:list')).toMatchObject([{ id: person.id, areaId: null, areaName: null }])
    await invoke('people:delete', person.id)
    expect(await invoke('equipment:list')).toMatchObject([{ id: equipment.id, personId: null, personName: null }])
    await invoke('equipment:delete', equipment.id)
    expect(await invoke('maintenance:list')).toMatchObject([{ id: maintenance.id, equipmentId: null, assetTag: null }])
    await invoke('maintenance:delete', maintenance.id)
    expect(await invoke('components:list')).toMatchObject([{ id: component.id, equipmentId: null, assetTag: null }])
    await invoke('components:delete', component.id)
    expect(await invoke('areas:list')).toEqual([])
    expect(await invoke('people:list')).toEqual([])
    expect(await invoke('equipment:list')).toEqual([])
    expect(await invoke('components:list')).toEqual([])
    expect(await invoke('dashboard:summary')).toMatchObject({
      peopleCount: 0, equipmentCount: 0, componentCount: 0, unassignedEquipment: 0,
      recentPeople: [],
    })

    repository.close()
    const reopened = await SqliteInventoryRepository.open(databasePath)
    expect(reopened.dashboard()).toMatchObject({
      peopleCount: 0, equipmentCount: 0, componentCount: 0, unassignedEquipment: 0,
    })
    reopened.close()
  })
})
