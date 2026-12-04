import { FormEvent, useMemo, useState } from 'react'
import {
  Button,
  Dropdown,
  Field,
  Input,
  Option,
  Text,
  Textarea,
  Title3,
  useFluent,
} from '@fluentui/react-components'
import { CheckmarkCircle24Regular, PersonSupport24Regular } from '@fluentui/react-icons'

type PublicSubmitResponse = {
  id: string
  status: 'Pendiente'
  created_at: string
}

const areas = ['Contabilidad', 'Ventas', 'Recursos Humanos', 'Operaciones']
const urgencies = ['Alta', 'Media', 'Baja'] as const

export function SupportReport() {
  useFluent()
  const [area, setArea] = useState('Contabilidad')
  const [name, setName] = useState('')
  const [equipmentAsset, setEquipmentAsset] = useState('')
  const [urgency, setUrgency] = useState<(typeof urgencies)[number]>('Media')
  const [description, setDescription] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [confirmation, setConfirmation] = useState<PublicSubmitResponse | null>(null)

  const supabaseUrl = useMemo(
    () => (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.replace(/\/$/, '') ?? '',
    [],
  )
  const publishableKey = useMemo(
    () => (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined) ?? '',
    [],
  )

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError('')
    setConfirmation(null)
    if (!supabaseUrl || !publishableKey) {
      setError('El servicio de reportes no está configurado.')
      return
    }
    if (name.trim().length < 2 || equipmentAsset.trim().length < 1 || description.trim().length < 10) {
      setError('Completa el nombre, equipo o activo y una descripción de al menos 10 caracteres.')
      return
    }
    setSubmitting(true)
    try {
      const response = await fetch(`${supabaseUrl}/functions/v1/support-reports`, {
        method: 'POST',
        headers: {
          'apikey': publishableKey,
          'Authorization': `Bearer ${publishableKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          area,
          name: name.trim(),
          equipmentAsset: equipmentAsset.trim(),
          urgency,
          description: description.trim(),
        }),
      })
      const body = await response.json().catch(() => null) as
        | PublicSubmitResponse
        | { error?: { message?: string } }
        | null
      if (!response.ok) {
        const message = body && 'error' in body ? body.error?.message : undefined
        throw new Error(message || 'No fue posible enviar el reporte.')
      }
      if (!body || !('id' in body) || typeof body.id !== 'string') {
        throw new Error('El servidor devolvió una respuesta no válida.')
      }
      setConfirmation(body)
      setName('')
      setEquipmentAsset('')
      setDescription('')
      setUrgency('Media')
      setArea('Contabilidad')
    } catch (submissionError) {
      setError(submissionError instanceof Error ? submissionError.message : 'No fue posible enviar el reporte.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <main className="support-public-page">
      <header className="support-public-header">
        <div className="support-brand"><PersonSupport24Regular /><span><strong>Soport_IT</strong><small>Centro de soporte</small></span></div>
      </header>
      <section className="support-report-layout">
        <aside className="support-report-aside">
          <p className="eyebrow">MESA DE AYUDA</p>
          <Title3>Reporta una incidencia</Title3>
          <Text block>Comparte los datos básicos del problema. No necesitas iniciar sesión ni enviar credenciales.</Text>
        </aside>
        <section className="support-report-card" aria-labelledby="support-form-title">
          {confirmation ? (
            <div className="support-confirmation" role="status">
              <CheckmarkCircle24Regular />
              <Title3 id="support-form-title">Reporte enviado</Title3>
              <Text block>El equipo de soporte recibió tu solicitud. Conserva el identificador para futuras consultas.</Text>
              <strong>{confirmation.id}</strong>
              <Button appearance="secondary" onClick={() => setConfirmation(null)}>Enviar otro reporte</Button>
            </div>
          ) : (
            <form onSubmit={submit} noValidate>
              <Title3 id="support-form-title">Datos del reporte</Title3>
              <Text block className="support-form-intro">Los campos marcados son obligatorios.</Text>
              <div className="support-form-grid">
                <Field label="Área *" required>
                  <Dropdown value={area} onOptionSelect={(_, data) => setArea(String(data.optionValue))}>
                    {areas.map((option) => <Option key={option} value={option}>{option}</Option>)}
                  </Dropdown>
                </Field>
                <Field label="Nombre del solicitante *" required>
                  <Input required value={name} maxLength={120} onChange={(_, data) => setName(data.value)} />
                </Field>
                <Field label="Equipo o activo *" required>
                  <Input required value={equipmentAsset} maxLength={120} onChange={(_, data) => setEquipmentAsset(data.value)} />
                </Field>
                <Field label="Urgencia *" required>
                  <Dropdown value={urgency} onOptionSelect={(_, data) => setUrgency(data.optionValue as (typeof urgencies)[number])}>
                    {urgencies.map((option) => <Option key={option} value={option}>{option}</Option>)}
                  </Dropdown>
                </Field>
                <Field className="support-description" label="Descripción del problema *" required>
                  <Textarea
                    required
                    resize="vertical"
                    rows={6}
                    value={description}
                    maxLength={2000}
                    onChange={(_, data) => setDescription(data.value)}
                  />
                </Field>
              </div>
              {error && <p className="support-error" role="alert">{error}</p>}
              <div className="support-actions">
                <Button appearance="primary" type="submit" disabled={submitting}>
                  {submitting ? 'Enviando…' : 'Enviar reporte'}
                </Button>
              </div>
            </form>
          )}
        </section>
      </section>
    </main>
  )
}
