export interface AreaRecord {
  id: string
  name: string
}

export interface PersonRecord {
  id: string
  name: string
  email: string
  phone: string
  status: string
  area_id: string | null
}

export interface EquipmentRecord {
  id: string
  asset_tag: string
  device_type: string
  laptop_brand: string
  serial_number: string
  purchase_date: string | null
  supplier: string
  purchase_price: number | null
  warranty_expiry_date: string | null
  ip_address: string
  processor: string
  memory_gb: number | null
  graphics_card: string
  disk_capacity_gb: number | null
  disk_type: string | null
  operating_system: string | null
  status: string
  person_id: string | null
  maintenance_done: boolean
  last_maintenance_date: string | null
  notes: string
}

export type EquipmentUpdateResult = Pick<EquipmentRecord, 'id' | 'ip_address' | 'maintenance_done' | 'last_maintenance_date'>

export interface PendingNoteRecord {
  id: string
  title: string
  content: string
  completed: boolean
}

export interface MaintenanceRecord {
  id: string
  equipment_id: string | null
  maintenance_date: string
  maintenance_type: 'Preventivo' | 'Correctivo'
  technician: string
  description: string
  cost: number | null
  next_maintenance_date: string | null
}

export interface PortalData {
  areas: AreaRecord[]
  people: PersonRecord[]
  equipment: EquipmentRecord[]
  pendingNotes: PendingNoteRecord[]
  maintenanceRecords: MaintenanceRecord[]
}

export type Section = 'equipment' | 'people' | 'areas' | 'pendingNotes' | 'purchases' | 'maintenance'

export interface SupportReportRecord {
  id: string
  folio: string
  area: string
  requester_name: string
  equipment_asset: string
  urgency: 'Alta' | 'Media' | 'Baja'
  description: string
  status: 'Pendiente' | 'En revision' | 'Resuelto'
  created_at: string
  updated_at: string
}
