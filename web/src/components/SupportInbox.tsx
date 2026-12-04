import { useEffect, useState } from 'react'
import { FunctionsHttpError } from '@supabase/supabase-js'
import type { Session, SupabaseClient } from '@supabase/supabase-js'
import {
  Badge,
  Button,
  Dropdown,
  Option,
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableHeaderCell,
  TableRow,
  Text,
  Title3,
  useFluent,
} from '@fluentui/react-components'
import type { SupportReportRecord } from '../types'

type Props = {
  supabase: SupabaseClient
  session: Session
  publishableKey: string
  supabaseUrl: string
  onBack: () => void
}

const statuses = ['Pendiente', 'En revision', 'Resuelto'] as const

export function SupportInbox({ supabase, session, publishableKey, supabaseUrl, onBack }: Props) {
  useFluent()
  const [reports, setReports] = useState<SupportReportRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [updating, setUpdating] = useState<string | null>(null)

  async function loadReports() {
    setLoading(true)
    setError('')
    try {
      const { data, error: invokeError } = await supabase.functions.invoke<{ reports: SupportReportRecord[] }>(
        'support-reports',
        { method: 'GET' },
      )
      if (invokeError instanceof FunctionsHttpError && invokeError.context instanceof Response) {
        const response = invokeError.context
        const body: unknown = await response.clone().json().catch(() => null)
        const serverMessage = getServerErrorMessage(body)
        if (response.status === 401) {
          throw new Error('Tu sesión no es válida o expiró. Cierra sesión e inicia de nuevo.')
        }
        if (response.status === 403) {
          throw new Error('Esta cuenta no está autorizada para revisar los reportes.')
        }
        throw new Error(serverMessage
          ? `No se pudieron cargar los reportes (HTTP ${response.status}): ${serverMessage}`
          : `No se pudieron cargar los reportes (HTTP ${response.status}).`)
      }
      if (invokeError) throw invokeError
      if (!data || !Array.isArray(data.reports)) throw new Error('El servidor devolvió una bandeja no válida.')
      setReports(data.reports)
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'No fue posible cargar los reportes.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadReports()
  }, [])

  async function updateStatus(reportId: string, status: (typeof statuses)[number]) {
    setUpdating(reportId)
    setError('')
    try {
      const response = await fetch(`${supabaseUrl}/functions/v1/support-reports/${reportId}/status`, {
        method: 'PATCH',
        headers: {
          'Authorization': `Bearer ${session.access_token}`,
          'apikey': publishableKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ status }),
      })
      const body = await response.json().catch(() => null) as
        | { report?: SupportReportRecord; error?: { message?: string } }
        | null
      if (!response.ok) {
        throw new Error(body?.error?.message || 'No fue posible actualizar el reporte.')
      }
      if (!body?.report) throw new Error('El servidor devolvió una actualización no válida.')
      setReports((current) => current.map((report) => report.id === reportId ? body.report! : report))
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : 'No fue posible actualizar el reporte.')
    } finally {
      setUpdating(null)
    }
  }

  return (
    <main className="support-inbox-page">
      <header className="support-inbox-header">
        <div>
          <p className="eyebrow">MESA DE SOPORTE</p>
          <Title3>Bandeja de reportes</Title3>
        </div>
        <div className="support-inbox-actions">
          <Button appearance="secondary" onClick={onBack}>Volver al inventario</Button>
          <Button appearance="primary" onClick={() => void loadReports()} disabled={loading}>
            {loading ? 'Cargando…' : 'Actualizar'}
          </Button>
        </div>
      </header>
      {error && <p className="support-error" role="alert">{error}</p>}
      {loading ? (
        <div className="support-inbox-state"><Text>Cargando reportes…</Text></div>
      ) : error ? (
        <div className="support-inbox-state"><Text>La bandeja no pudo cargarse. Corrige el error e intenta actualizar.</Text></div>
      ) : reports.length === 0 ? (
        <div className="support-inbox-state"><Text>No hay reportes enviados.</Text></div>
      ) : (
        <div className="support-table-card">
          <Table aria-label="Reportes de soporte">
            <TableHeader>
              <TableRow>
                <TableHeaderCell>Folio</TableHeaderCell>
                <TableHeaderCell>Área</TableHeaderCell>
                <TableHeaderCell>Solicitante</TableHeaderCell>
                <TableHeaderCell>Equipo</TableHeaderCell>
                <TableHeaderCell>Urgencia</TableHeaderCell>
                <TableHeaderCell>Estado</TableHeaderCell>
                <TableHeaderCell>Recibido</TableHeaderCell>
              </TableRow>
            </TableHeader>
            <TableBody>
              {reports.map((report) => (
                <TableRow key={report.id}>
                  <TableCell><strong>{report.folio}</strong></TableCell>
                  <TableCell>{report.area}</TableCell>
                  <TableCell>{report.requester_name}</TableCell>
                  <TableCell>{report.equipment_asset}</TableCell>
                  <TableCell>
                    <Badge appearance={report.urgency === 'Alta' ? 'filled' : 'tint'} color={report.urgency === 'Alta' ? 'danger' : report.urgency === 'Media' ? 'warning' : 'informative'}>
                      {report.urgency}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <Dropdown
                      aria-label={`Estado de ${report.folio}`}
                      disabled={updating === report.id}
                      value={report.status}
                      onOptionSelect={(_, data) => void updateStatus(report.id, data.optionValue as (typeof statuses)[number])}
                    >
                      {statuses.map((status) => <Option key={status} value={status}>{status}</Option>)}
                    </Dropdown>
                  </TableCell>
                  <TableCell>{formatSupportDate(report.created_at)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </main>
  )
}

function getServerErrorMessage(body: unknown): string | undefined {
  if (!body || typeof body !== 'object' || !('error' in body)) return undefined
  const error = body.error
  if (!error || typeof error !== 'object' || !('message' in error)) return undefined
  return typeof error.message === 'string' ? error.message : undefined
}

function formatSupportDate(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' })
}
