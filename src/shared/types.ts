export type EquipmentStatus = 'Operativo' | 'Mantenimiento' | 'Baja'

export type UpdateStatus =
  | { state: 'idle' | 'checking' | 'not-available' }
  | { state: 'available' | 'downloaded'; version: string }
  | { state: 'downloading'; percent: number }
  | { state: 'error'; message: string }

export interface Area {
  id: number
  name: string
  createdAt: string
}

export interface Person {
  id: number
  name: string
  email: string
  phone: string
  areaId: number | null
  areaName: string | null
  equipmentId: number | null
  assetTag: string | null
  status: 'Activo' | 'Inactivo'
  createdAt: string
}

export interface Equipment {
  id: number
  assetTag: string
  personId: number | null
  personName: string | null
  areaName: string | null
  deviceType: 'Laptop' | 'Escritorio' | 'Impresora' | 'Monitor'
  laptopBrand: string
  serialNumber: string
  purchaseDate: string | null
  supplier: string
  purchasePrice: number | null
  warrantyExpiryDate: string | null
  ipAddress: string
  processor: string
  memoryGb: number | null
  graphicsCard: string
  diskCapacityGb: number | null
  diskType: 'SSD' | 'HDD' | null
  operatingSystem: 'Windows 10' | 'Windows 11' | null
  maintenanceDone: boolean
  lastMaintenanceDate: string | null
  status: EquipmentStatus
  notes: string
  componentCount: number
  createdAt: string
}

export interface InventoryComponent {
  id: number
  name: string
  category: string
  brand: string
  model: string
  serialNumber: string
  equipmentId: number | null
  assetTag: string | null
  createdAt: string
}

export interface MaintenanceRecord {
  id: number
  equipmentId: number | null
  assetTag: string | null
  maintenanceDate: string
  maintenanceType: 'Preventivo' | 'Correctivo'
  technician: string
  description: string
  cost: number | null
  nextMaintenanceDate: string | null
  createdAt: string
}

export type MaintenanceRecordInput = Pick<MaintenanceRecord,
  'equipmentId' | 'maintenanceDate' | 'maintenanceType' | 'technician' | 'description' | 'cost' | 'nextMaintenanceDate'
>

export interface PasswordEntry {
  id: number
  title: string
  username: string
  password: string
  url: string
  notes: string
  createdAt: string
  updatedAt: string
}

export interface PendingNote {
  id: number
  title: string
  content: string
  completed: boolean
  createdAt: string
  updatedAt: string
}

export interface DashboardSummary {
  peopleCount: number
  equipmentCount: number
  componentCount: number
  unassignedEquipment: number
  maintenancePending: number
  equipmentStatusCounts: Record<EquipmentStatus, number>
  equipmentTypeCounts: { deviceType: Equipment['deviceType']; count: number }[]
  recentEquipment: Equipment[]
  recentPeople: Person[]
}

export interface SyncStatus {
  state: 'idle' | 'signed-out' | 'signed-in' | 'syncing' | 'synced' | 'error' | 'conflict'
  email?: string
  role?: 'admin' | 'editor'
  message?: string
  synchronizedAt?: string
  conflict?: EquipmentSyncConflict
}

export interface EquipmentSyncConflict {
  localId: number
  assetTag: string
  local: EquipmentConflictDetails
  remote: EquipmentConflictDetails
}

export interface EquipmentConflictDetails {
  assetTag: string
  deviceType: string
  laptopBrand: string
  serialNumber: string
  ipAddress: string
  processor: string
  memoryGb: number | null
  diskCapacityGb: number | null
  maintenanceDone: boolean
  lastMaintenanceDate: string | null
}

export type EquipmentConflictResolution =
  | { action: 'same' }
  | { action: 'different'; assetTag: string }
  | { action: 'cancel' }

export interface SupabaseAccount {
  id: string
  email: string | null
  createdAt: string
  lastSignInAt: string | null
  emailConfirmedAt: string | null
}

export type SupabaseAccountsResult =
  | { state: 'success'; accounts: SupabaseAccount[] }
  | { state: 'error'; message: string }

export type PersonInput = Pick<Person, 'name' | 'email' | 'phone' | 'areaId' | 'status'>
export type EquipmentInput = Pick<Equipment, 'assetTag' | 'personId' | 'deviceType' | 'laptopBrand' | 'serialNumber' | 'ipAddress' | 'processor' | 'memoryGb' | 'graphicsCard' | 'diskCapacityGb' | 'diskType' | 'operatingSystem' | 'maintenanceDone' | 'lastMaintenanceDate' | 'status' | 'notes'>
  & Partial<Pick<Equipment, 'purchaseDate' | 'supplier' | 'purchasePrice' | 'warrantyExpiryDate'>>
export type ComponentInput = Pick<InventoryComponent, 'name' | 'category' | 'brand' | 'model' | 'serialNumber' | 'equipmentId'>
export type PasswordInput = Pick<PasswordEntry, 'title' | 'username' | 'password' | 'url' | 'notes'>
export type PendingNoteInput = Pick<PendingNote, 'title' | 'content' | 'completed'>
