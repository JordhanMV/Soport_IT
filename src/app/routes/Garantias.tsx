import { useCallback, useEffect, useState } from 'react'
import { Button, Input, Spinner } from '@fluentui/react-components'
import { Search20Regular } from '@fluentui/react-icons'
import { useNavigate } from 'react-router-dom'
import { inventoryApi } from '../../api'
import type { Equipment } from '../../shared/types'
import { EmptyState, Feedback } from '../../components/Feedback'
import { PageHeader } from '../../components/PageHeader'

export function Garantias() {
  const [rows, setRows] = useState<Equipment[]>([])
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const navigate = useNavigate()

  const refresh = useCallback(async () => {
    setLoading(true)
    try { setRows(await inventoryApi.equipment(query)); setError('') }
    catch (reason) { setError(messageOf(reason)) }
    finally { setLoading(false) }
  }, [query])
  useEffect(() => { void refresh() }, [refresh])

  const today = new Date().toISOString().slice(0, 10)
  const hasPurchaseInfo = (item: Equipment) => Boolean(item.purchaseDate || item.supplier || item.purchasePrice !== null || item.warrantyExpiryDate)
  const warrantyStatus = (date: string | null) => {
    if (!date) return { label: 'Sin fecha', className: 'neutral' }
    const daysLeft = Math.ceil((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000)
    if (daysLeft < 0) return { label: 'Vencida', className: 'danger' }
    if (daysLeft <= 30) return { label: 'Por vencer', className: 'warning' }
    return { label: 'Vigente', className: 'success' }
  }
  const tracked = rows.filter(hasPurchaseInfo)
  const expiring = tracked.filter((item) => {
    const daysLeft = item.warrantyExpiryDate
      ? Math.ceil((Date.parse(`${item.warrantyExpiryDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000)
      : Number.POSITIVE_INFINITY
    return daysLeft >= 0 && daysLeft <= 30
  }).length

  return <>
    <PageHeader title="Compras y garantías" description="Consulta proveedor, costo, fecha de compra y vencimiento de garantía por equipo.">
      <Button appearance="primary" onClick={() => navigate('/equipos')}>Registrar datos de compra</Button>
    </PageHeader>
    <Feedback error={error} />
    <section className="card">
      <div className="card-heading"><div><h2>Control de compras y garantías</h2><p>{tracked.length} equipos con datos de compra · {expiring} garantías por vencer en 30 días</p></div></div>
      <div className="toolbar">
        <Input className="toolbar-search" contentBefore={<Search20Regular />} value={query} onChange={(_, data) => setQuery(data.value)} placeholder="Buscar por equipo, persona, serie o proveedor" aria-label="Buscar compras y garantías" />
        <span className="count-label">{rows.length} equipos</span>
      </div>
      {loading ? <div className="loading"><Spinner label="Cargando compras y garantías…" /></div> : rows.length === 0 ? (
        <EmptyState title={query ? 'Sin coincidencias' : 'Aún no hay equipos'} detail={query ? 'Prueba con otro identificador o proveedor.' : 'Registra equipos para comenzar el control de compras.'} />
      ) : <div className="table-wrap"><table className="data-table">
        <thead><tr><th>Equipo</th><th>Tipo</th><th>Persona asignada</th><th>Fecha de compra</th><th>Proveedor</th><th>Costo</th><th>Vencimiento de garantía</th><th>Estado de garantía</th><th><span className="sr-only">Acciones</span></th></tr></thead>
        <tbody>{rows.map((item) => {
          const warranty = warrantyStatus(item.warrantyExpiryDate)
          return <tr key={item.id}>
            <td><strong className="table-primary">{item.assetTag}</strong></td>
            <td>{item.deviceType}</td>
            <td>{item.personName || <span className="muted">Sin asignar</span>}</td>
            <td>{formatDate(item.purchaseDate)}</td>
            <td>{item.supplier || '—'}</td>
            <td>{item.purchasePrice === null ? '—' : formatCurrency(item.purchasePrice)}</td>
            <td>{formatDate(item.warrantyExpiryDate)}</td>
            <td><span className={`status ${warranty.className}`}>{warranty.label}</span></td>
            <td><Button size="small" appearance="subtle" onClick={() => navigate(`/equipos?editar=${item.id}`)}>Editar en Equipos</Button></td>
          </tr>
        })}</tbody>
      </table></div>}
    </section>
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
  return error instanceof Error ? error.message : 'Ocurrió un error al consultar las garantías.'
}
