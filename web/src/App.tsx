import { FormEvent, useEffect, useMemo, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase, supabaseConfigError } from './supabase'
import type { PortalData, Section } from './types'

const sectionLabels: Record<Section, string> = {
  equipment: 'Equipos',
  people: 'Personas',
  areas: 'Áreas',
  pendingNotes: 'Pendientes',
}

const emptyData: PortalData = { areas: [], people: [], equipment: [], pendingNotes: [] }

export function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [authLoading, setAuthLoading] = useState(true)
  const [authError, setAuthError] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [data, setData] = useState<PortalData>(emptyData)
  const [dataLoading, setDataLoading] = useState(false)
  const [dataError, setDataError] = useState('')
  const [maintenanceError, setMaintenanceError] = useState('')
  const [updatingEquipment, setUpdatingEquipment] = useState<string | null>(null)
  const [section, setSection] = useState<Section>('equipment')
  const [search, setSearch] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)

  useEffect(() => {
    if (!supabase) {
      setAuthLoading(false)
      return
    }

    let active = true
    const { data: authListener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (active) {
        setSession(nextSession)
        setAuthError('')
      }
    })

    void supabase.auth.getSession().then(({ data: sessionData, error }) => {
      if (!active) return
      if (error) setAuthError(error.message)
      setSession(sessionData.session)
      setAuthLoading(false)
    }).catch((error: unknown) => {
      if (!active) return
      setAuthError(errorMessage(error))
      setAuthLoading(false)
    })

    return () => {
      active = false
      authListener.subscription.unsubscribe()
    }
  }, [])

  useEffect(() => {
    if (!supabase || !session) {
      setData(emptyData)
      return
    }

    let active = true
    setDataLoading(true)
    setDataError('')
    void supabase.functions.invoke<PortalData>('inventory-read').then(({ data: result, error }) => {
      if (!active) return
      if (error) {
        setDataError(error.message)
        return
      }
      if (!result || !Array.isArray(result.areas) || !Array.isArray(result.people) ||
        !Array.isArray(result.equipment) || !Array.isArray(result.pendingNotes)) {
        setDataError('El servidor devolvió datos de inventario no válidos.')
        return
      }
      setData(result)
    }).catch((error: unknown) => {
      if (active) setDataError(errorMessage(error))
    }).finally(() => {
      if (active) setDataLoading(false)
    })

    return () => { active = false }
  }, [session, refreshKey])

  const counts = useMemo(() => [
    { label: 'Equipos', value: data.equipment.length },
    { label: 'Personas', value: data.people.length },
    { label: 'Áreas', value: data.areas.length },
    { label: 'Pendientes', value: data.pendingNotes.filter((note) => !note.completed).length },
  ], [data])

  async function signIn(event: FormEvent) {
    event.preventDefault()
    if (!supabase) return
    setAuthLoading(true)
    setAuthError('')
    try {
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
      if (error) setAuthError(error.message)
      else setPassword('')
    } catch (error) {
      setAuthError(errorMessage(error))
    } finally {
      setAuthLoading(false)
    }
  }

  async function signOut() {
    if (!supabase) return
    setAuthError('')
    const { error } = await supabase.auth.signOut()
    if (error) setAuthError(error.message)
  }

  async function updateMaintenance(item: PortalData['equipment'][number], maintenanceDone: boolean) {
    if (!supabase) {
      setMaintenanceError('No está disponible la conexión con Supabase.')
      return
    }
    setMaintenanceError('')
    setUpdatingEquipment(item.id)
    try {
      const { data: result, error } = await supabase.functions.invoke<PortalData['equipment'][number]>(
        'inventory-maintenance-update',
        {
          body: {
            equipmentId: item.id,
            maintenanceDone,
            lastMaintenanceDate: maintenanceDone
              ? item.last_maintenance_date ?? localDateString()
              : null,
          },
        },
      )
      if (error) throw error
      if (!result || result.id !== item.id || typeof result.maintenance_done !== 'boolean' ||
        (result.last_maintenance_date !== null && typeof result.last_maintenance_date !== 'string')) {
        throw new Error('El servidor devolvió una actualización de mantenimiento no válida.')
      }
      setData((current) => ({
        ...current,
        equipment: current.equipment.map((equipment) => equipment.id === item.id
          ? {
            ...equipment,
            maintenance_done: result.maintenance_done,
            last_maintenance_date: result.last_maintenance_date,
          }
          : equipment),
      }))
    } catch (error) {
      setMaintenanceError(errorMessage(error))
    } finally {
      setUpdatingEquipment(null)
    }
  }

  if (supabaseConfigError) return <MessagePage title="Configuración pendiente" message={supabaseConfigError} />
  if (authLoading) return <div className="screen-state"><span className="loader" />Conectando…</div>
  if (!session) return <main className="login-page">
    <section className="login-card">
      <div className="brand-mark">SI</div>
      <p className="eyebrow">PORTAL DE CONSULTA</p>
      <h1>Inventario de soporte</h1>
      <p className="login-description">Inicia sesión con una cuenta autorizada para consultar el inventario compartido.</p>
      <form onSubmit={signIn} className="login-form">
        <label>Correo electrónico
          <input required autoComplete="username" type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
        </label>
        <label>Contraseña
          <input required autoComplete="current-password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} />
        </label>
        {authError && <p className="error-message" role="alert">{authError}</p>}
        <button className="primary-button" disabled={authLoading} type="submit">
          {authLoading ? 'Iniciando sesión…' : 'Iniciar sesión'}
        </button>
      </form>
      <p className="login-footnote">Solo las cuentas integrantes del espacio compartido tienen acceso.</p>
    </section>
  </main>

  const areaNames = new Map(data.areas.map((area) => [area.id, area.name]))
  const peopleById = new Map(data.people.map((person) => [person.id, person]))
  const normalizedSearch = search.trim().toLocaleLowerCase()

  return <div className="portal-shell">
    <header className="topbar">
      <a className="brand" href="#" aria-label="Inventario Soport_IT">
        <span className="brand-mark">SI</span>
        <span><strong>Soport_IT</strong><small>Inventario compartido</small></span>
      </a>
      <div className="account-controls">
        <span className="user-email">{session.user.email}</span>
        <button className="text-button" type="button" onClick={() => void signOut()}>Cerrar sesión</button>
      </div>
    </header>

    <main className="portal-content">
      <div className="page-heading">
        <div><p className="eyebrow">ESPACIO DE TRABAJO</p><h1>Inventario de soporte</h1><p>Inventario sincronizado con Supabase.</p></div>
        <button className="refresh-button" type="button" disabled={dataLoading} onClick={() => setRefreshKey((key) => key + 1)}>
          {dataLoading ? 'Actualizando…' : 'Actualizar datos'}
        </button>
      </div>

      <section className="summary-grid" aria-label="Resumen del inventario">
        {counts.map((item) => <article className="summary-card" key={item.label}>
          <span>{item.label}</span><strong>{item.value}</strong>
        </article>)}
      </section>

      <section className="data-card">
        <div className="section-tabs" role="tablist" aria-label="Secciones del inventario">
          {(Object.keys(sectionLabels) as Section[]).map((key) => <button
            aria-selected={section === key}
            className={section === key ? 'tab active' : 'tab'}
            key={key}
            onClick={() => { setSection(key); setSearch('') }}
            role="tab"
            type="button"
          >
            {sectionLabels[key]}
            <span>{key === 'pendingNotes'
              ? data.pendingNotes.length
              : key === 'equipment' ? data.equipment.length
                : key === 'people' ? data.people.length : data.areas.length}</span>
          </button>)}
        </div>

        <div className="data-toolbar">
          <div><h2>{sectionLabels[section]}</h2><p>{dataLoading ? 'Cargando datos…' : `${visibleCount(section, data, normalizedSearch, areaNames, peopleById)} registros`}</p></div>
          <input aria-label={`Buscar ${sectionLabels[section].toLocaleLowerCase()}`} placeholder="Buscar…" value={search} onChange={(event) => setSearch(event.target.value)} />
        </div>

        {dataError && <p className="error-banner" role="alert">{dataError}</p>}
        {maintenanceError && <p className="error-banner" role="alert">{maintenanceError}</p>}
        {dataLoading ? <div className="table-state"><span className="loader" />Cargando inventario…</div> : <div className="table-scroll">
          {section === 'equipment' && <table><thead><tr><th>Identificador</th><th>Tipo</th><th>Dirección IP</th><th>Persona asignada</th><th>Área</th><th>Mantenimiento</th><th>Estado</th></tr></thead>
            <tbody>{data.equipment.filter((item) => matches([item.asset_tag, item.ip_address, item.device_type, item.status, item.maintenance_done ? 'realizado' : 'pendiente', peopleById.get(item.person_id ?? '')?.name], normalizedSearch)).map((item) => {
              const person = peopleById.get(item.person_id ?? '')
              return <tr key={item.id}>
                <td className="emphasis">{item.asset_tag}</td><td>{item.device_type}</td><td>{item.ip_address || '—'}</td>
                <td>{person?.name || 'Sin asignar'}</td><td>{person?.area_id ? areaNames.get(person.area_id) || '—' : '—'}</td>
                <td>
                  <select
                    aria-label={`Mantenimiento realizado para ${item.asset_tag}`}
                    className="maintenance-select"
                    disabled={updatingEquipment !== null}
                    value={item.maintenance_done ? 'yes' : 'no'}
                    onChange={(event) => void updateMaintenance(item, event.target.value === 'yes')}
                  >
                    <option value="no">No / pendiente</option><option value="yes">Sí / realizado</option>
                  </select>
                  {item.maintenance_done && item.last_maintenance_date && <small className="maintenance-date">Último: {formatDate(item.last_maintenance_date)}</small>}
                </td>
                <td><StatusPill value={item.status} /></td>
              </tr>
            })}</tbody></table>}
          {section === 'people' && <table><thead><tr><th>Nombre</th><th>Correo</th><th>Área</th><th>Estado</th></tr></thead>
            <tbody>{data.people.filter((item) => matches([item.name, item.email, item.status, item.area_id ? areaNames.get(item.area_id) : ''], normalizedSearch)).map((item) => <tr key={item.id}><td className="emphasis">{item.name}</td><td>{item.email || '—'}</td><td>{item.area_id ? areaNames.get(item.area_id) || '—' : '—'}</td><td><StatusPill value={item.status} /></td></tr>)}</tbody></table>}
          {section === 'areas' && <table><thead><tr><th>Área</th><th>Personas</th><th>Equipos asignados</th></tr></thead>
            <tbody>{data.areas.filter((area) => matches([area.name], normalizedSearch)).map((area) => {
              const people = data.people.filter((person) => person.area_id === area.id)
              const equipmentCount = data.equipment.filter((item) => people.some((person) => person.id === item.person_id)).length
              return <tr key={area.id}><td className="emphasis">{area.name}</td><td>{people.length}</td><td>{equipmentCount}</td></tr>
            })}</tbody></table>}
          {section === 'pendingNotes' && <table><thead><tr><th>Pendiente</th><th>Detalle</th><th>Estado</th></tr></thead>
            <tbody>{data.pendingNotes.filter((item) => matches([item.title, item.content, item.completed ? 'completado' : 'pendiente'], normalizedSearch)).map((item) => <tr key={item.id}><td className="emphasis">{item.title}</td><td className="note-content">{item.content || '—'}</td><td><StatusPill value={item.completed ? 'Completado' : 'Pendiente'} /></td></tr>)}</tbody></table>}
          {visibleCount(section, data, normalizedSearch, areaNames, peopleById) === 0 && <div className="empty-state">No hay registros para mostrar.</div>}
        </div>}
      </section>
      <footer>El estado del mantenimiento se puede actualizar aquí o desde la aplicación de inventario.</footer>
    </main>
  </div>
}

function visibleCount(section: Section, data: PortalData, search: string, areas: Map<string, string>, people: Map<string, PortalData['people'][number]>): number {
  if (section === 'equipment') return data.equipment.filter((item) => matches([item.asset_tag, item.ip_address, item.device_type, item.status, item.maintenance_done ? 'realizado' : 'pendiente', people.get(item.person_id ?? '')?.name], search)).length
  if (section === 'people') return data.people.filter((item) => matches([item.name, item.email, item.status, item.area_id ? areas.get(item.area_id) : ''], search)).length
  if (section === 'areas') return data.areas.filter((item) => matches([item.name], search)).length
  return data.pendingNotes.filter((item) => matches([item.title, item.content, item.completed ? 'completado' : 'pendiente'], search)).length
}

function matches(values: Array<string | undefined | null>, search: string): boolean {
  return !search || values.some((value) => value?.toLocaleLowerCase().includes(search))
}

function StatusPill({ value }: { value: string }) {
  const normalized = value.toLocaleLowerCase()
  const style = normalized.includes('activo') || normalized.includes('operativo') || normalized.includes('completado')
    ? 'status-pill good'
    : normalized.includes('baja') || normalized.includes('inactivo')
      ? 'status-pill muted'
      : 'status-pill pending'
  return <span className={style}>{value}</span>
}

function MessagePage({ title, message }: { title: string; message: string }) {
  return <main className="screen-state"><section><div className="brand-mark">SI</div><h1>{title}</h1><p>{message}</p></section></main>
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function localDateString(): string {
  const date = new Date()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

function formatDate(value: string): string {
  const date = new Date(`${value}T00:00:00`)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('es-MX')
}
