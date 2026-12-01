export interface AreaRecord {
  id: string
  name: string
}

export interface PersonRecord {
  id: string
  name: string
  email: string
  status: string
  area_id: string | null
}

export interface EquipmentRecord {
  id: string
  asset_tag: string
  device_type: string
  ip_address: string
  status: string
  person_id: string | null
  maintenance_done: boolean
  last_maintenance_date: string | null
}

export interface PendingNoteRecord {
  id: string
  title: string
  content: string
  completed: boolean
}

export interface PortalData {
  areas: AreaRecord[]
  people: PersonRecord[]
  equipment: EquipmentRecord[]
  pendingNotes: PendingNoteRecord[]
}

export type Section = 'equipment' | 'people' | 'areas' | 'pendingNotes'
