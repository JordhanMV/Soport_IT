import { Button } from '@fluentui/react-components'
import type { Equipment, Person } from '../shared/types'

export type InventoryDetailRecord =
  | { kind: 'equipment'; record: Equipment }
  | { kind: 'person'; record: Person }

export function InventoryDetailDialog({ detail, onClose }: { detail: InventoryDetailRecord; onClose: () => void }) {
  const title = detail.kind === 'equipment' ? detail.record.assetTag : detail.record.name

  return <div className="modal-backdrop" onMouseDown={(event) => {
    if (event.target === event.currentTarget) onClose()
  }}>
    <section className="record-modal dashboard-detail-modal" role="dialog" aria-modal="true" aria-labelledby="dashboard-detail-title">
      <div className="dashboard-detail-heading">
        <div>
          <div className="eyebrow">{detail.kind === 'equipment' ? 'DETALLES DEL EQUIPO' : 'DETALLES DE LA PERSONA'}</div>
          <h2 id="dashboard-detail-title">{title}</h2>
        </div>
        <Button appearance="subtle" aria-label="Cerrar tarjeta" onClick={onClose}>×</Button>
      </div>
      {detail.kind === 'equipment'
        ? <EquipmentDetails record={detail.record} />
        : <PersonDetails record={detail.record} />}
    </section>
  </div>
}

function EquipmentDetails({ record }: { record: Equipment }) {
  return <DetailGrid items={[
    ['Tipo de equipo', deviceTypeLabel(record.deviceType)],
    [record.deviceType === 'Escritorio' || record.deviceType === 'Monitor' ? 'Marca del monitor' : 'Marca', record.laptopBrand],
    ['Número de serie del monitor', record.deviceType === 'Escritorio' || record.deviceType === 'Monitor' ? record.serialNumber : null],
    ['Persona asignada', record.personName],
    ['Área', record.areaName],
    ['Fecha de compra', record.purchaseDate ? formatDate(record.purchaseDate) : null],
    ['Proveedor', record.supplier],
    ['Costo de compra', record.purchasePrice === null ? null : formatCurrency(record.purchasePrice)],
    ['Vencimiento de garantía', record.warrantyExpiryDate ? formatDate(record.warrantyExpiryDate) : null],
    ['Dirección IP', record.ipAddress],
    ['Procesador', record.processor],
    ['Memoria RAM', record.memoryGb === null ? null : `${record.memoryGb} GB`],
    ['Tarjeta gráfica', record.graphicsCard],
    ['Almacenamiento', record.diskCapacityGb === null ? record.diskType : `${record.diskCapacityGb} GB${record.diskType ? ` ${record.diskType}` : ''}`],
    ['Sistema operativo', record.operatingSystem],
    ['Mantenimiento', record.maintenanceDone
      ? `Realizado${record.lastMaintenanceDate ? ` — ${formatDate(record.lastMaintenanceDate)}` : ''}`
      : 'Pendiente'],
    ['Componentes', record.componentCount],
    ['Estado', record.status],
    ['Notas', record.notes],
  ]} />
}

function PersonDetails({ record }: { record: Person }) {
  return <DetailGrid items={[
    ['Nombre', record.name],
    ['Estado', record.status],
    ['Área', record.areaName],
    ['Correo electrónico', record.email],
    ['Teléfono', record.phone],
    ['Equipo asignado', record.assetTag],
  ]} />
}

function DetailGrid({ items }: { items: Array<[string, string | number | null | undefined]> }) {
  return <dl className="dashboard-detail-grid">{items.filter(([, value]) => value !== null && value !== undefined && value !== '').map(([label, value]) => (
    <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
  ))}</dl>
}

function deviceTypeLabel(deviceType: Equipment['deviceType']): string {
  return deviceType === 'Escritorio' ? 'Computadora de escritorio'
    : deviceType === 'Laptop' ? 'Laptop'
      : deviceType === 'Impresora' ? 'Impresora'
        : 'Monitor'
}

function formatDate(value: string): string {
  const date = new Date(`${value}T00:00:00`)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('es-MX')
}

function formatCurrency(value: number): string {
  return new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(value)
}
