import { useEffect, useState } from 'react'
import { Button, Spinner } from '@fluentui/react-components'
import { Desktop20Regular, People20Regular, Memory16Regular, ArrowRight20Regular, Add20Regular, ArrowClockwise20Regular, Building20Regular } from '@fluentui/react-icons'
import { Link, useNavigate } from 'react-router-dom'
import { inventoryApi } from '../../api'
import type { DashboardSummary, Equipment, EquipmentStatus, Person } from '../../shared/types'
import { PageHeader } from '../../components/PageHeader'
import { EmptyState } from '../../components/Feedback'
import { InventoryDetailDialog, type InventoryDetailRecord } from '../../components/InventoryDetailDialog'

export function Panel() {
  const navigate = useNavigate()
  const [summary, setSummary] = useState<DashboardSummary | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [selectedDetail, setSelectedDetail] = useState<InventoryDetailRecord | null>(null)

  async function loadSummary() {
    setLoading(true)
    setError('')
    try { setSummary(await inventoryApi.dashboard()) }
    catch (reason) { setError(messageOf(reason)) }
    finally { setLoading(false) }
  }

  useEffect(() => { void loadSummary() }, [])

  return (
    <>
      <PageHeader title="Dashboard" description={`Resumen general del inventario · ${new Date().toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}`}>
        <Button appearance="primary" icon={<Add20Regular />} onClick={() => navigate('/equipos')}>Registrar equipo</Button>
      </PageHeader>
      {loading && !summary ? <div className="loading"><Spinner label="Cargando dashboard…" /></div> : error && !summary ? (
        <section className="dashboard-error" role="alert">
          <strong>No se pudo cargar el dashboard</strong>
          <span>{error}</span>
          <Button appearance="secondary" icon={<ArrowClockwise20Regular />} onClick={() => void loadSummary()}>Reintentar</Button>
        </section>
      ) : summary && (
        <>
          <section className="kpi-grid" aria-label="Resumen del inventario">
            <Kpi label="Personas activas" value={summary.peopleCount} detail="En el directorio" icon={<People20Regular />} tone="blue" />
            <Kpi label="Equipos" value={summary.equipmentCount} detail="Computadoras y periféricos" icon={<Desktop20Regular />} tone="teal" />
            <Kpi label="Componentes" value={summary.componentCount} detail="Piezas registradas" icon={<Memory16Regular />} tone="violet" />
            <Kpi label="En mantenimiento" value={summary.maintenancePending} detail="Requieren atención" icon={<span className="unassigned-icon">!</span>} warn={summary.maintenancePending > 0} tone="amber" />
            <Kpi label="Sin asignar" value={summary.unassignedEquipment} detail="Disponibles para asignar" icon={<span className="unassigned-icon">↗</span>} warn={summary.unassignedEquipment > 0} tone="slate" />
          </section>
          <div className="dashboard-insights">
            <section className="card dashboard-card">
              <div className="card-heading">
                <div><h2>Estado del inventario</h2><p>Distribución de los {summary.equipmentCount} equipos registrados</p></div>
              </div>
              <div className="dashboard-chart-list">
                {statusRows.map(({ label, key, tone }) => (
                  <MetricBar key={key} label={label} value={summary.equipmentStatusCounts[key]} total={summary.equipmentCount} tone={tone} />
                ))}
              </div>
              <div className="dashboard-total"><span>Componentes registrados</span><strong>{summary.componentCount}</strong></div>
            </section>
            <section className="card dashboard-card">
              <div className="card-heading">
                <div><h2>Equipos por tipo</h2><p>Composición de tu inventario</p></div>
                <Building20Regular className="dashboard-heading-icon" />
              </div>
              {summary.equipmentTypeCounts.length === 0 ? <EmptyState title="Sin equipos todavía" detail="Al registrar equipos aparecerá aquí su distribución." /> : (
                <div className="type-breakdown">
                  {summary.equipmentTypeCounts.map(({ deviceType, count }) => (
                    <div className="type-row" key={deviceType}>
                      <span className="type-icon"><Desktop20Regular /></span>
                      <span className="type-name">{deviceTypeLabel(deviceType)}</span>
                      <strong>{count}</strong>
                      <span className="type-share">{summary.equipmentCount ? Math.round(count / summary.equipmentCount * 100) : 0}%</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
          <div className="dashboard-records">
            <section className="card dashboard-recent">
              <div className="card-heading">
                <div><h2>Equipos recientes</h2><p>Selecciona un equipo para ver sus datos.</p></div>
                <Link className="inline-link" to="/equipos">Ver inventario <ArrowRight20Regular /></Link>
              </div>
              {summary.recentEquipment.length === 0 ? (
                <EmptyState title="Aún no hay equipos" detail="Registra el primer equipo para comenzar el inventario." />
              ) : <EquipmentTable rows={summary.recentEquipment} onSelect={(record) => setSelectedDetail({ kind: 'equipment', record })} />}
            </section>
            <section className="card dashboard-recent">
              <div className="card-heading">
                <div><h2>Personas recientes</h2><p>Selecciona una persona para ver su información.</p></div>
                <Link className="inline-link" to="/personas">Ver directorio <ArrowRight20Regular /></Link>
              </div>
              {summary.recentPeople.length === 0 ? (
                <EmptyState title="Aún no hay personas" detail="Registra personas para verlas aquí." />
              ) : <PeopleTable rows={summary.recentPeople} onSelect={(record) => setSelectedDetail({ kind: 'person', record })} />}
            </section>
          </div>
          <div className="quick-links">
            <Link to="/personas"><People20Regular /> Directorio de personas <ArrowRight20Regular /></Link>
            <Link to="/componentes"><Memory16Regular /> Administrar componentes <ArrowRight20Regular /></Link>
            <Link to="/areas"><Building20Regular /> Administrar áreas <ArrowRight20Regular /></Link>
          </div>
        </>
      )}
      {selectedDetail && <InventoryDetailDialog detail={selectedDetail} onClose={() => setSelectedDetail(null)} />}
    </>
  )
}

const statusRows: { label: string; key: EquipmentStatus; tone: string }[] = [
  { label: 'Operativos', key: 'Operativo', tone: 'success' },
  { label: 'En mantenimiento', key: 'Mantenimiento', tone: 'warning' },
  { label: 'Dados de baja', key: 'Baja', tone: 'danger' },
]

function Kpi({ label, value, detail, icon, warn, tone }: { label: string; value: number; detail: string; icon: import('react').ReactNode; warn?: boolean; tone: string }) {
  return <article className={`kpi-card kpi-card--${tone}`}><div className="kpi-top"><span>{label}</span><span className="kpi-icon">{icon}</span></div><div className="kpi-value">{value}</div><div className={`kpi-foot${warn ? ' warning-text' : ''}`}>{detail}</div></article>
}

function MetricBar({ label, value, total, tone }: { label: string; value: number; total: number; tone: string }) {
  const percent = total ? Math.round(value / total * 100) : 0
  return <div className="metric-row">
    <div className="metric-label"><span>{label}</span><strong>{value}<small>{` ${percent}%`}</small></strong></div>
    <div className="metric-track" role="img" aria-label={`${label}: ${value} de ${total} (${percent}%)`}>
      <span className={`metric-fill metric-fill--${tone}`} style={{ width: `${percent}%` }} />
    </div>
  </div>
}

function deviceTypeLabel(deviceType: Equipment['deviceType']): string {
  return deviceType === 'Escritorio' ? 'Computadoras de escritorio'
    : deviceType === 'Laptop' ? 'Laptops'
      : deviceType === 'Impresora' ? 'Impresoras'
        : 'Monitores'
}

export function EquipmentTable({ rows, onSelect }: { rows: DashboardSummary['recentEquipment']; onSelect: (record: Equipment) => void }) {
  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead><tr><th>Equipo</th><th>Tipo</th><th>Persona asignada</th><th>Monitor</th><th>Procesador</th><th>Estado</th></tr></thead>
        <tbody>{rows.map((row) => (
          <tr key={row.id}>
            <td><button className="dashboard-record-button" type="button" onClick={() => onSelect(row)} aria-haspopup="dialog"><strong className="table-primary">{row.assetTag}</strong><span className="table-secondary">{row.areaName || 'Sin área'}</span></button></td>
            <td>{deviceTypeLabel(row.deviceType)}</td>
            <td>{row.personName || <span className="muted">Sin asignar</span>}</td>
            <td>{row.deviceType === 'Escritorio' && row.laptopBrand ? <><span>{row.laptopBrand}</span><span className="table-secondary">{row.serialNumber || 'Sin serie'}</span></> : '—'}</td>
            <td>{row.processor || '—'}</td>
            <td><Status status={row.status} /></td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  )
}

function PeopleTable({ rows, onSelect }: { rows: DashboardSummary['recentPeople']; onSelect: (record: Person) => void }) {
  return <div className="table-wrap">
    <table className="data-table">
      <thead><tr><th>Persona</th><th>Área</th><th>Estado</th></tr></thead>
      <tbody>{rows.map((person) => (
        <tr key={person.id}>
          <td><button className="dashboard-record-button" type="button" onClick={() => onSelect(person)} aria-haspopup="dialog">
            <strong className="table-primary">{person.name}</strong><span className="table-secondary">{person.email || 'Sin correo'}</span>
          </button></td>
          <td>{person.areaName || 'Sin área'}</td>
          <td><Status status={person.status} /></td>
        </tr>
      ))}</tbody>
    </table>
  </div>
}

export function Status({ status }: { status: string }) {
  const style = status === 'Operativo' || status === 'Activo' ? 'success' : status === 'Mantenimiento' ? 'warning' : status === 'Baja' || status === 'Inactivo' ? 'danger' : 'neutral'
  return <span className={`status ${style}`}>{status}</span>
}

function messageOf(error: unknown) { return error instanceof Error ? error.message : 'No se pudieron cargar los datos locales.' }
