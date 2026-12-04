import { FormEvent, useCallback, useEffect, useState } from 'react'
import { Button, Input, Spinner } from '@fluentui/react-components'
import { Add20Regular, Delete20Regular, Edit20Regular, Search20Regular } from '@fluentui/react-icons'
import { inventoryApi } from '../../api'
import type { Equipment, MaintenanceRecord, MaintenanceRecordInput } from '../../shared/types'
import { EmptyState, Feedback } from '../../components/Feedback'
import { PageHeader } from '../../components/PageHeader'

const blank: MaintenanceRecordInput = {
  equipmentId: 0, maintenanceDate: new Date().toISOString().slice(0, 10), maintenanceType: 'Preventivo',
  technician: '', description: '', cost: null, nextMaintenanceDate: null,
}

export function Mantenimientos() {
  const [rows, setRows] = useState<MaintenanceRecord[]>([])
  const [equipment, setEquipment] = useState<Equipment[]>([])
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<MaintenanceRecord | null>(null)
  const [form, setForm] = useState<MaintenanceRecordInput>(blank)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  const refresh = useCallback(async () => {
    setLoading(true)
    try { setRows(await inventoryApi.maintenanceRecords(query)); setError('') }
    catch (reason) { setError(messageOf(reason)) }
    finally { setLoading(false) }
  }, [query])
  useEffect(() => { void refresh() }, [refresh])
  useEffect(() => { inventoryApi.equipment().then(setEquipment).catch((reason: unknown) => setError(messageOf(reason))) }, [])

  function start(record?: MaintenanceRecord) {
    setEditing(record ?? null)
    setForm(record ? {
      equipmentId: record.equipmentId ?? 0, maintenanceDate: record.maintenanceDate,
      maintenanceType: record.maintenanceType, technician: record.technician, description: record.description,
      cost: record.cost, nextMaintenanceDate: record.nextMaintenanceDate,
    } : { ...blank, equipmentId: equipment[0]?.id ?? 0 })
    setError('')
    setOpen(true)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    setSaving(true)
    try { await inventoryApi.saveMaintenanceRecord(form, editing?.id); setOpen(false); await refresh() }
    catch (reason) { setError(messageOf(reason)) }
    finally { setSaving(false) }
  }

  async function remove(record: MaintenanceRecord) {
    if (!window.confirm(`¿Eliminar el mantenimiento del equipo ${record.assetTag ?? 'eliminado'} del ${formatDate(record.maintenanceDate)}?`)) return
    try { await inventoryApi.deleteMaintenanceRecord(record.id); await refresh() }
    catch (reason) { setError(messageOf(reason)) }
  }

  return <>
    <PageHeader title="Historial de mantenimiento" description="Registra trabajos preventivos y correctivos, responsables, costos y próximas fechas.">
      <Button appearance="primary" icon={<Add20Regular />} onClick={() => start()} disabled={!equipment.length}>Registrar mantenimiento</Button>
    </PageHeader>
    <Feedback error={error && !open ? error : ''} />
    <section className="card">
      <div className="card-heading"><div><h2>Historial de trabajos</h2><p>{rows.length} registros de mantenimiento</p></div></div>
      <div className="toolbar">
        <Input className="toolbar-search" contentBefore={<Search20Regular />} value={query} onChange={(_, data) => setQuery(data.value)} placeholder="Buscar por equipo, técnico o trabajo" aria-label="Buscar historial de mantenimiento" />
        <span className="count-label">Datos locales sincronizables</span>
      </div>
      {loading ? <div className="loading"><Spinner label="Cargando historial…" /></div> : rows.length === 0 ? (
        <EmptyState title="Aún no hay mantenimientos" detail={equipment.length ? 'Registra el primer trabajo realizado a un equipo.' : 'Primero registra un equipo en el inventario.'} />
      ) : <div className="table-wrap"><table className="data-table">
        <thead><tr><th>Fecha</th><th>Equipo</th><th>Tipo</th><th>Trabajo realizado</th><th>Técnico</th><th>Costo</th><th>Próximo mantenimiento</th><th><span className="sr-only">Acciones</span></th></tr></thead>
        <tbody>{rows.map((record) => <tr key={record.id}>
          <td>{formatDate(record.maintenanceDate)}</td>
          <td>{record.assetTag ? <strong className="table-primary">{record.assetTag}</strong> : <span className="muted">Equipo eliminado</span>}</td>
          <td><span className={`status ${record.maintenanceType === 'Preventivo' ? 'success' : 'warning'}`}>{record.maintenanceType}</span></td>
          <td className="maintenance-description">{record.description}</td>
          <td>{record.technician || '—'}</td>
          <td>{record.cost === null ? '—' : formatCurrency(record.cost)}</td>
          <td>{formatDate(record.nextMaintenanceDate)}</td>
          <td><div className="table-actions">
            <Button className="icon-button" size="small" appearance="subtle" icon={<Edit20Regular />} aria-label={`Editar mantenimiento de ${record.assetTag ?? 'equipo eliminado'}`} disabled={!record.equipmentId} onClick={() => start(record)} />
            <Button className="icon-button" size="small" appearance="subtle" icon={<Delete20Regular />} aria-label="Eliminar mantenimiento" onClick={() => void remove(record)} />
          </div></td>
        </tr>)}</tbody>
      </table></div>}
    </section>
    {open && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setOpen(false) }}>
      <section className="record-modal" role="dialog" aria-modal="true" aria-labelledby="maintenance-title">
        <h2 id="maintenance-title">{editing ? 'Editar mantenimiento' : 'Registrar mantenimiento'}</h2>
        <p className="modal-subtitle">Guarda el historial de servicio asociado al equipo.</p>
        <form onSubmit={submit}>
          <div className="form-grid">
            <label className="form-field span-2">Equipo <select required value={form.equipmentId || ''} onChange={(event) => setForm({ ...form, equipmentId: Number(event.target.value) })}>
              <option value="" disabled>Selecciona un equipo</option>
              {equipment.map((item) => <option key={item.id} value={item.id}>{item.assetTag} — {item.deviceType}{item.personName ? ` · ${item.personName}` : ''}</option>)}
            </select></label>
            <label className="form-field">Fecha del mantenimiento <input required type="date" value={form.maintenanceDate} onChange={(event) => setForm({ ...form, maintenanceDate: event.target.value })} /></label>
            <label className="form-field">Tipo <select value={form.maintenanceType} onChange={(event) => setForm({ ...form, maintenanceType: event.target.value as MaintenanceRecordInput['maintenanceType'] })}><option>Preventivo</option><option>Correctivo</option></select></label>
            <label className="form-field">Técnico responsable <input value={form.technician} onChange={(event) => setForm({ ...form, technician: event.target.value })} placeholder="Nombre del técnico" /></label>
            <label className="form-field">Costo <input type="number" min="0" step="0.01" value={form.cost ?? ''} onChange={(event) => setForm({ ...form, cost: event.target.value ? Number(event.target.value) : null })} placeholder="Ej. 850" /></label>
            <label className="form-field">Próximo mantenimiento <input type="date" value={form.nextMaintenanceDate ?? ''} onChange={(event) => setForm({ ...form, nextMaintenanceDate: event.target.value || null })} /></label>
            <label className="form-field span-2">Trabajo realizado <textarea required rows={4} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="Describe el servicio, reparación o piezas reemplazadas" /></label>
          </div>
          {error && <p className="modal-error" role="alert">{error}</p>}
          <div className="form-actions"><Button type="button" appearance="secondary" onClick={() => setOpen(false)}>Cancelar</Button><Button type="submit" appearance="primary" disabled={saving}>{saving ? 'Guardando…' : 'Guardar mantenimiento'}</Button></div>
        </form>
      </section>
    </div>}
  </>
}

function formatDate(value: string | null): string {
  if (!value) return '—'
  const date = new Date(`${value}T00:00:00`)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('es-MX')
}

function formatCurrency(value: number): string {
  return new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(value)
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Ocurrió un error al consultar el historial de mantenimiento.'
}
