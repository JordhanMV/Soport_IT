import { FormEvent, useCallback, useEffect, useState } from 'react'
import { Button, Input, Spinner } from '@fluentui/react-components'
import { Add20Regular, Search20Regular, Edit20Regular, Delete20Regular, ArrowDownload20Regular } from '@fluentui/react-icons'
import { inventoryApi } from '../../api'
import { useSearchParams } from 'react-router-dom'
import type { Equipment, EquipmentInput, Person } from '../../shared/types'
import { PageHeader } from '../../components/PageHeader'
import { EmptyState, Feedback } from '../../components/Feedback'
import { InventoryDetailDialog } from '../../components/InventoryDetailDialog'
import { Status } from './Panel'

const blank: EquipmentInput = {
  assetTag: '', personId: null, deviceType: 'Escritorio', laptopBrand: '', serialNumber: '', processor: '',
  ipAddress: '', memoryGb: null, graphicsCard: '', diskCapacityGb: null, diskType: null, status: 'Operativo', notes: '',
  operatingSystem: null, maintenanceDone: false, lastMaintenanceDate: null,
  purchaseDate: null, supplier: '', purchasePrice: null, warrantyExpiryDate: null,
}

export function Equipos() {
  const [searchParams, setSearchParams] = useSearchParams()
  const [rows, setRows] = useState<Equipment[]>([])
  const [people, setPeople] = useState<Person[]>([])
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<Equipment | null>(null)
  const [selectedEquipment, setSelectedEquipment] = useState<Equipment | null>(null)
  const [form, setForm] = useState<EquipmentInput>(blank)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [exporting, setExporting] = useState(false)
  const onlyUnassigned = searchParams.get('sinAsignar') === 'true'
  const visibleRows = onlyUnassigned ? rows.filter((item) => item.personId === null) : rows

  const refresh = useCallback(async () => {
    setLoading(true)
    try { setRows(await inventoryApi.equipment(query)); setError('') }
    catch (reason) { setError(messageOf(reason)) }
    finally { setLoading(false) }
  }, [query])
  useEffect(() => { void refresh() }, [refresh])
  useEffect(() => { inventoryApi.people().then(setPeople).catch((reason: unknown) => setError(messageOf(reason))) }, [])
  useEffect(() => {
    const editId = Number(searchParams.get('editar'))
    if (!loading && editId && rows.some((item) => item.id === editId)) {
      start(rows.find((item) => item.id === editId))
      setSearchParams({}, { replace: true })
    }
  }, [loading, rows, searchParams, setSearchParams])

  function start(equipment?: Equipment) {
    setEditing(equipment ?? null)
    setForm(equipment ? {
      assetTag: equipment.assetTag, personId: equipment.personId, deviceType: equipment.deviceType,
      laptopBrand: equipment.laptopBrand, serialNumber: equipment.serialNumber,
      ipAddress: equipment.ipAddress, processor: equipment.processor, memoryGb: equipment.memoryGb,
      graphicsCard: equipment.graphicsCard, diskCapacityGb: equipment.diskCapacityGb,
      diskType: equipment.diskType, status: equipment.status, notes: equipment.notes,
      operatingSystem: equipment.operatingSystem, maintenanceDone: equipment.maintenanceDone,
      lastMaintenanceDate: equipment.lastMaintenanceDate,
      purchaseDate: equipment.purchaseDate, supplier: equipment.supplier, purchasePrice: equipment.purchasePrice,
      warrantyExpiryDate: equipment.warrantyExpiryDate,
    } : blank)
    setError('')
    setOpen(true)
  }
  async function submit(event: FormEvent) {
    event.preventDefault()
    setSaving(true)
    try {
      const shouldAddMaintenanceRecord = form.maintenanceDone
        && (!editing?.maintenanceDone || form.lastMaintenanceDate !== editing.lastMaintenanceDate)
      const savedEquipment = await inventoryApi.saveEquipment(form, editing?.id)
      if (shouldAddMaintenanceRecord && form.lastMaintenanceDate) {
        await inventoryApi.saveMaintenanceRecord({
          equipmentId: savedEquipment.id,
          maintenanceDate: form.lastMaintenanceDate,
          maintenanceType: 'Preventivo',
          technician: '',
          description: 'Mantenimiento registrado desde la ficha del equipo.',
          cost: null,
          nextMaintenanceDate: null,
        })
      }
      setOpen(false)
      await refresh()
    }
    catch (reason) { setError(messageOf(reason)) }
    finally { setSaving(false) }
  }
  async function remove(item: Equipment) {
    if (!window.confirm(`¿Eliminar el equipo ${item.assetTag}? Los componentes vinculados y el historial de mantenimiento quedarán sin asignar.`)) return
    try { await inventoryApi.deleteEquipment(item.id); await refresh() }
    catch (reason) { setError(messageOf(reason)) }
  }
  async function exportPdf() {
    setExporting(true)
    try {
      const result = await inventoryApi.exportInventoryPdf()
      if (result.saved) setError('')
    } catch (reason) { setError(messageOf(reason)) }
    finally { setExporting(false) }
  }

  return <>
    <PageHeader title="Equipos" description="Registra computadoras e impresoras. Los datos del monitor se guardan dentro de la computadora de escritorio.">
      <Button appearance="secondary" icon={<ArrowDownload20Regular />} disabled={exporting} onClick={() => void exportPdf()}>{exporting ? 'Generando PDF…' : 'Descargar PDF'}</Button>
      <Button appearance="primary" icon={<Add20Regular />} onClick={() => start()}>Nuevo equipo</Button>
    </PageHeader>
    <Feedback error={error && !open ? error : ''} />
    <section className="card">
      <div className="card-heading"><div><h2>{onlyUnassigned ? 'Equipos sin asignar' : 'Listado de equipos'}</h2><p>{visibleRows.length} {visibleRows.length === 1 ? 'equipo registrado' : 'equipos registrados'}</p></div>{onlyUnassigned && <Button appearance="subtle" onClick={() => setSearchParams({})}>Ver todos los equipos</Button>}</div>
      <div className="toolbar">
        <Input className="toolbar-search" contentBefore={<Search20Regular />} value={query} onChange={(_, data) => setQuery(data.value)} placeholder="Buscar por identificador, serie, IP, persona o CPU" aria-label="Buscar equipos" />
        <span className="count-label">Inventario local</span>
      </div>
      {loading ? <div className="loading"><Spinner label="Cargando equipos…" /></div> : visibleRows.length === 0 ? (
        <EmptyState title={onlyUnassigned ? 'No hay equipos sin asignar' : query ? 'Sin coincidencias' : 'Aún no hay equipos'} detail={onlyUnassigned ? 'Todos los equipos tienen una persona asignada.' : query ? 'Prueba con otro identificador o persona.' : 'Registra una computadora para iniciar el inventario.'} />
      ) : <div className="table-wrap"><table className="data-table">
        <thead><tr><th>Equipo</th><th>Tipo</th><th>Número de serie</th><th>Dirección IP</th><th>Sistema operativo</th><th>Persona asignada</th><th>Procesador</th><th>Memoria</th><th>Tarjeta gráfica</th><th>Almacenamiento</th><th>Mantenimiento</th><th>Componentes</th><th>Estado</th><th><span className="sr-only">Acciones</span></th></tr></thead>
        <tbody>{visibleRows.map((item) => <tr key={item.id}>
          <td><button className="dashboard-record-button" type="button" aria-haspopup="dialog" aria-label={`Ver información de ${item.assetTag}`} onClick={() => setSelectedEquipment(item)}><strong className="table-primary">{item.assetTag}</strong><span className="table-secondary">{item.areaName || 'Sin área'}</span></button></td>
          <td>{item.deviceType}{item.laptopBrand ? <span className="table-secondary">{item.deviceType === 'Escritorio' ? `Monitor: ${item.laptopBrand}` : item.laptopBrand}</span> : null}</td>
          <td>{item.deviceType === 'Escritorio' || item.deviceType === 'Monitor' ? item.serialNumber || '—' : '—'}</td>
          <td>{item.ipAddress || '—'}</td>
          <td>{item.operatingSystem || '—'}</td>
          <td>{item.personName || <span className="muted">Sin asignar</span>}</td>
          <td>{item.processor || '—'}</td>
          <td>{item.memoryGb ? `${item.memoryGb} GB` : '—'}</td>
          <td>{item.graphicsCard || '—'}</td>
          <td>{item.diskCapacityGb !== null ? `${item.diskCapacityGb} GB${item.diskType ? ` ${item.diskType}` : ''}` : item.diskType || '—'}</td>
          <td>{item.maintenanceDone ? <><span className="status success">Realizado</span>{item.lastMaintenanceDate && <span className="table-secondary">{formatDate(item.lastMaintenanceDate)}</span>}</> : <span className="status neutral">Pendiente</span>}</td>
          <td>{item.componentCount}</td>
          <td><Status status={item.status} /></td>
          <td><div className="table-actions"><Button className="icon-button" size="small" appearance="subtle" icon={<Edit20Regular />} aria-label={`Editar ${item.assetTag}`} onClick={() => start(item)} /><Button className="icon-button" size="small" appearance="subtle" icon={<Delete20Regular />} aria-label={`Eliminar ${item.assetTag}`} onClick={() => void remove(item)} /></div></td>
        </tr>)}</tbody>
      </table></div>}
    </section>
    {open && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setOpen(false) }}>
      <section className="record-modal" role="dialog" aria-modal="true" aria-labelledby="equipment-title">
        <h2 id="equipment-title">{editing ? 'Editar equipo' : 'Registrar equipo'}</h2><p className="modal-subtitle">Asigna equipo y registra sus características principales.</p>
        <form onSubmit={submit}>
          <div className="form-grid">
            <label className="form-field">Identificador <input required autoFocus value={form.assetTag} onChange={(e) => setForm({ ...form, assetTag: e.target.value })} placeholder="Ej. FIN-043" /></label>
            <label className="form-field">Persona asignada <select value={form.personId ?? ''} onChange={(e) => setForm({ ...form, personId: e.target.value ? Number(e.target.value) : null })}><option value="">Sin asignar</option>{people.filter((person) => person.status === 'Activo').map((person) => <option key={person.id} value={person.id}>{person.name} — {person.areaName || 'Sin área'}</option>)}</select></label>
            <label className="form-field">Tipo de equipo <select value={form.deviceType} onChange={(e) => {
              const deviceType = e.target.value as EquipmentInput['deviceType']
              const monitorDetails = deviceType === 'Escritorio' || deviceType === 'Monitor'
              const previousMonitorDetails = form.deviceType === 'Escritorio' || form.deviceType === 'Monitor'
              const preserveBrand = deviceType === 'Laptop'
                ? form.deviceType === 'Laptop'
                : deviceType === 'Impresora'
                  ? form.deviceType === 'Impresora'
                  : monitorDetails && previousMonitorDetails
              setForm({
                ...form,
                deviceType,
                laptopBrand: preserveBrand ? form.laptopBrand : '',
                serialNumber: monitorDetails ? form.serialNumber : '',
              })
            }}><option value="Escritorio">Computadora de escritorio</option><option value="Laptop">Laptop</option><option value="Impresora">Impresora</option>{editing?.deviceType === 'Monitor' && <option value="Monitor">Monitor (registro anterior)</option>}</select></label>
            {form.deviceType === 'Laptop' && <label className="form-field">Marca de laptop <input required value={form.laptopBrand} onChange={(e) => setForm({ ...form, laptopBrand: e.target.value })} placeholder="Ej. HP, Lenovo, Dell" /></label>}
            {form.deviceType === 'Impresora' && <label className="form-field">Marca <input value={form.laptopBrand} onChange={(e) => setForm({ ...form, laptopBrand: e.target.value })} placeholder="Ej. Epson, Canon" /></label>}
            {form.deviceType === 'Monitor' && <>
              <label className="form-field">Marca del monitor <input value={form.laptopBrand} onChange={(e) => setForm({ ...form, laptopBrand: e.target.value })} placeholder="Ej. Samsung, LG, Dell" /></label>
              <label className="form-field">Número de serie del monitor <input maxLength={120} value={form.serialNumber} onChange={(e) => setForm({ ...form, serialNumber: e.target.value })} placeholder="Ej. SN-123456" /></label>
            </>}
            <label className="form-field">Dirección IP <input value={form.ipAddress} onChange={(e) => setForm({ ...form, ipAddress: e.target.value })} placeholder="Ej. 192.168.1.25" /></label>
            {(form.deviceType === 'Laptop' || form.deviceType === 'Escritorio') && <>
              {form.deviceType === 'Escritorio' && <>
                <label className="form-field">Marca del monitor <input value={form.laptopBrand} onChange={(e) => setForm({ ...form, laptopBrand: e.target.value })} placeholder="Ej. Samsung, LG, Dell" /></label>
                <label className="form-field">Número de serie del monitor <input maxLength={120} value={form.serialNumber} onChange={(e) => setForm({ ...form, serialNumber: e.target.value })} placeholder="Ej. SN-123456" /></label>
              </>}
              <label className="form-field">Procesador <input value={form.processor} onChange={(e) => setForm({ ...form, processor: e.target.value })} placeholder="Marca y modelo" /></label>
              <label className="form-field">Memoria RAM (GB) <input type="number" min="0" step="1" value={form.memoryGb ?? ''} onChange={(e) => setForm({ ...form, memoryGb: e.target.value ? Number(e.target.value) : null })} placeholder="Ej. 16" /></label>
              <label className="form-field">Tarjeta gráfica <input value={form.graphicsCard} onChange={(e) => setForm({ ...form, graphicsCard: e.target.value })} placeholder="Marca y modelo" /></label>
              <label className="form-field">Capacidad del disco (GB) <input type="number" min="0" step="1" value={form.diskCapacityGb ?? ''} onChange={(e) => setForm({ ...form, diskCapacityGb: e.target.value ? Number(e.target.value) : null })} placeholder="Ej. 512" /></label>
              <label className="form-field">Tipo de disco <select value={form.diskType ?? ''} onChange={(e) => setForm({ ...form, diskType: e.target.value ? e.target.value as NonNullable<EquipmentInput['diskType']> : null })}><option value="">Sin especificar</option><option value="SSD">SSD</option><option value="HDD">HDD</option></select></label>
              <label className="form-field">Sistema operativo <select value={form.operatingSystem ?? ''} onChange={(e) => setForm({ ...form, operatingSystem: e.target.value ? e.target.value as NonNullable<EquipmentInput['operatingSystem']> : null })}><option value="">Sin especificar</option><option value="Windows 10">Windows 10</option><option value="Windows 11">Windows 11</option></select></label>
            </>}
            <label className="form-field">Mantenimiento realizado <select value={form.maintenanceDone ? 'si' : 'no'} onChange={(e) => {
              const maintenanceDone = e.target.value === 'si'
              setForm({ ...form, maintenanceDone, lastMaintenanceDate: maintenanceDone ? form.lastMaintenanceDate ?? localDateInputValue() : null })
            }}><option value="no">No / pendiente</option><option value="si">Sí</option></select></label>
            {form.maintenanceDone && <label className="form-field">Fecha del último mantenimiento <input required type="date" value={form.lastMaintenanceDate ?? ''} onChange={(e) => setForm({ ...form, lastMaintenanceDate: e.target.value || null })} /></label>}
            <label className="form-field">Fecha de compra <input type="date" value={form.purchaseDate ?? ''} onChange={(e) => setForm({ ...form, purchaseDate: e.target.value || null })} /></label>
            <label className="form-field">Proveedor <input value={form.supplier} onChange={(e) => setForm({ ...form, supplier: e.target.value })} placeholder="Empresa o tienda" /></label>
            <label className="form-field">Costo de compra <input type="number" min="0" step="0.01" value={form.purchasePrice ?? ''} onChange={(e) => setForm({ ...form, purchasePrice: e.target.value ? Number(e.target.value) : null })} placeholder="Ej. 12500" /></label>
            <label className="form-field">Vencimiento de garantía <input type="date" value={form.warrantyExpiryDate ?? ''} onChange={(e) => setForm({ ...form, warrantyExpiryDate: e.target.value || null })} /></label>
            <label className="form-field">Estado <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as EquipmentInput['status'] })}><option>Operativo</option><option>Mantenimiento</option><option>Baja</option></select></label>
            <label className="form-field span-2">Notas <textarea rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Detalles adicionales del equipo" /></label>
          </div>
          {error && <p className="modal-error" role="alert">{error}</p>}
          <div className="form-actions"><Button type="button" appearance="secondary" onClick={() => setOpen(false)}>Cancelar</Button><Button type="submit" appearance="primary" disabled={saving}>{saving ? 'Guardando…' : 'Guardar equipo'}</Button></div>
        </form>
      </section>
    </div>}
    {selectedEquipment && <InventoryDetailDialog
      detail={{ kind: 'equipment', record: selectedEquipment }}
      onClose={() => setSelectedEquipment(null)}
    />}
  </>
}

function messageOf(error: unknown) { return error instanceof Error ? error.message : 'Ocurrió un error al consultar equipos.' }

function formatDate(value: string): string {
  const date = new Date(`${value}T00:00:00`)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('es-MX')
}

function localDateInputValue(): string {
  const date = new Date()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}
