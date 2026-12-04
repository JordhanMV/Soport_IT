import { FormEvent, useEffect, useMemo, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { publishableKey, supabase, supabaseConfigError, supabaseUrl } from './supabase'
import type { EquipmentRecord, EquipmentUpdateResult, PersonRecord, PortalData, Section } from './types'
import { SupportReport } from './components/SupportReport'
import { SupportInbox } from './components/SupportInbox'

const sectionLabels: Record<Section, string> = {
  equipment: 'Equipos',
  people: 'Personas',
  areas: 'Áreas',
  pendingNotes: 'Pendientes',
  purchases: 'Compras y garantías',
  maintenance: 'Mantenimiento',
}

const emptyData: PortalData = { areas: [], people: [], equipment: [], pendingNotes: [], maintenanceRecords: [] }

type SelectedDetail =
  | { kind: 'equipment'; record: EquipmentRecord }
  | { kind: 'person'; record: PersonRecord }

export function App() {
  const routeParam = new URLSearchParams(window.location.search).get('route')
  const normalizedPath = window.location.pathname.replace(/\/+$/, '')
  const publicSupportPath = normalizedPath.endsWith('/reporte') || routeParam === 'reporte'
  const supportInboxPath = normalizedPath.endsWith('/reportes') || routeParam === 'reportes'
  const [session, setSession] = useState<Session | null>(null)
  const [authLoading, setAuthLoading] = useState(true)
  const [authError, setAuthError] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [data, setData] = useState<PortalData>(emptyData)
  const [dataLoading, setDataLoading] = useState(false)
  const [dataError, setDataError] = useState('')
  const [equipmentUpdateError, setEquipmentUpdateError] = useState('')
  const [updatingEquipment, setUpdatingEquipment] = useState<string | null>(null)
  const [selectedDetail, setSelectedDetail] = useState<SelectedDetail | null>(null)
  const [ipDraft, setIpDraft] = useState('')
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
        !Array.isArray(result.equipment) || !Array.isArray(result.pendingNotes) ||
        !Array.isArray(result.maintenanceRecords)) {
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

  function showEquipment(item: EquipmentRecord) {
    setSelectedDetail({ kind: 'equipment', record: item })
    setIpDraft(item.ip_address)
    setEquipmentUpdateError('')
  }

  function showPerson(item: PersonRecord) {
    setSelectedDetail({ kind: 'person', record: item })
    setEquipmentUpdateError('')
  }

  function applyEquipmentUpdate(id: string, result: EquipmentUpdateResult) {
    setData((current) => ({
      ...current,
      equipment: current.equipment.map((equipment) => equipment.id === id
        ? {
          ...equipment,
          ip_address: result.ip_address,
          maintenance_done: result.maintenance_done,
          last_maintenance_date: result.last_maintenance_date,
        }
        : equipment),
    }))
    setSelectedDetail((current) => current?.kind === 'equipment' && current.record.id === id
      ? { kind: 'equipment', record: { ...current.record, ...result } }
      : current)
    setIpDraft(result.ip_address)
  }

  async function updateMaintenance(item: PortalData['equipment'][number], maintenanceDone: boolean) {
    if (!supabase) {
      setEquipmentUpdateError('No está disponible la conexión con Supabase.')
      return
    }
    setEquipmentUpdateError('')
    setUpdatingEquipment(item.id)
    try {
      const { data: result, error } = await supabase.functions.invoke<EquipmentUpdateResult>(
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
      if (!result || result.id !== item.id || typeof result.ip_address !== 'string' ||
        typeof result.maintenance_done !== 'boolean' ||
        (result.last_maintenance_date !== null && typeof result.last_maintenance_date !== 'string')) {
        throw new Error('El servidor devolvió una actualización de mantenimiento no válida.')
      }
      applyEquipmentUpdate(item.id, result)
    } catch (error) {
      setEquipmentUpdateError(errorMessage(error))
    } finally {
      setUpdatingEquipment(null)
    }
  }

  async function saveEquipmentIp() {
    if (selectedDetail?.kind !== 'equipment') return
    if (!supabase) {
      setEquipmentUpdateError('No está disponible la conexión con Supabase.')
      return
    }
    const item = selectedDetail.record
    const ipAddress = ipDraft.trim()
    if (ipAddress.length > 255) {
      setEquipmentUpdateError('La dirección IP no puede superar 255 caracteres.')
      return
    }
    setEquipmentUpdateError('')
    setUpdatingEquipment(item.id)
    try {
      const { data: result, error } = await supabase.functions.invoke<EquipmentUpdateResult>(
        'inventory-maintenance-update',
        { body: { equipmentId: item.id, ipAddress } },
      )
      if (error) throw error
      if (!result || result.id !== item.id || typeof result.ip_address !== 'string' ||
        typeof result.maintenance_done !== 'boolean' ||
        (result.last_maintenance_date !== null && typeof result.last_maintenance_date !== 'string')) {
        throw new Error('El servidor devolvió una actualización de equipo no válida.')
      }
      applyEquipmentUpdate(item.id, result)
    } catch (error) {
      setEquipmentUpdateError(errorMessage(error))
    } finally {
      setUpdatingEquipment(null)
    }
  }

  if (publicSupportPath) return <SupportReport />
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

  if (supportInboxPath) {
    if (!supabase) return <MessagePage title="Configuración pendiente" message="No está disponible la conexión con Supabase." />
    return <SupportInbox
      supabase={supabase}
      session={session}
      publishableKey={publishableKey}
      supabaseUrl={supabaseUrl}
      onBack={() => {
        window.location.assign(import.meta.env.BASE_URL)
      }}
    />
  }

  const areaNames = new Map(data.areas.map((area) => [area.id, area.name]))
  const peopleById = new Map(data.people.map((person) => [person.id, person]))
  const equipmentById = new Map(data.equipment.map((item) => [item.id, item]))
  const selectedEquipmentPerson = selectedDetail?.kind === 'equipment'
    ? peopleById.get(selectedDetail.record.person_id ?? '')
    : undefined
  const selectedEquipmentArea = selectedEquipmentPerson?.area_id
    ? areaNames.get(selectedEquipmentPerson.area_id) || '—'
    : '—'
  const assignedEquipment = selectedDetail?.kind === 'person'
    ? data.equipment.filter((item) => item.person_id === selectedDetail.record.id)
    : []
  const normalizedSearch = search.trim().toLocaleLowerCase()

  return <div className="portal-shell">
    <header className="topbar">
      <a className="brand" href="#" aria-label="Inventario Soport_IT">
        <span className="brand-mark">SI</span>
        <span><strong>Soport_IT</strong><small>Inventario compartido</small></span>
      </a>
      <div className="account-controls">
        <span className="user-email">{session.user.email}</span>
        <a className="text-button" href={`${import.meta.env.BASE_URL}reportes`}>Reportes</a>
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
            <span>{sectionCount(key, data)}</span>
          </button>)}
        </div>

        <div className="data-toolbar">
          <div><h2>{sectionLabels[section]}</h2><p>{dataLoading ? 'Cargando datos…' : `${visibleCount(section, data, normalizedSearch, areaNames, peopleById, equipmentById)} registros`}</p></div>
          <input aria-label={`Buscar ${sectionLabels[section].toLocaleLowerCase()}`} placeholder="Buscar…" value={search} onChange={(event) => setSearch(event.target.value)} />
        </div>

        {dataError && <p className="error-banner" role="alert">{dataError}</p>}
        {equipmentUpdateError && !selectedDetail && <p className="error-banner" role="alert">{equipmentUpdateError}</p>}
        {dataLoading ? <div className="table-state"><span className="loader" />Cargando inventario…</div> : <div className="table-scroll">
          {section === 'equipment' && <table><thead><tr><th>Identificador</th><th>Tipo</th><th>Marca</th><th>Número de serie</th><th>Dirección IP</th><th>Persona asignada</th><th>Área</th><th>Mantenimiento</th><th>Estado</th></tr></thead>
            <tbody>{data.equipment.filter((item) => matches([item.asset_tag, item.ip_address, item.device_type, item.laptop_brand, item.serial_number, item.status, item.maintenance_done ? 'realizado' : 'pendiente', peopleById.get(item.person_id ?? '')?.name], normalizedSearch)).map((item) => {
              const person = peopleById.get(item.person_id ?? '')
              return <tr key={item.id}>
                <td className="emphasis"><button className="record-link" type="button" onClick={() => showEquipment(item)}>{item.asset_tag}</button></td>
                <td>{item.device_type}</td><td>{item.laptop_brand ? item.device_type === 'Escritorio' ? `Monitor: ${item.laptop_brand}` : item.laptop_brand : '—'}</td>
                <td>{item.device_type === 'Escritorio' || item.device_type === 'Monitor' ? item.serial_number || '—' : '—'}</td>
                <td>{item.ip_address || '—'}</td>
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
            <tbody>{data.people.filter((item) => matches([item.name, item.email, item.status, item.area_id ? areaNames.get(item.area_id) : ''], normalizedSearch)).map((item) => <tr key={item.id}>
              <td className="emphasis"><button className="record-link" type="button" onClick={() => showPerson(item)}>{item.name}</button></td>
              <td>{item.email || '—'}</td><td>{item.area_id ? areaNames.get(item.area_id) || '—' : '—'}</td><td><StatusPill value={item.status} /></td>
            </tr>)}</tbody></table>}
          {section === 'areas' && <table><thead><tr><th>Área</th><th>Personas</th><th>Equipos asignados</th></tr></thead>
            <tbody>{data.areas.filter((area) => matches([area.name], normalizedSearch)).map((area) => {
              const people = data.people.filter((person) => person.area_id === area.id)
              const equipmentCount = data.equipment.filter((item) => people.some((person) => person.id === item.person_id)).length
              return <tr key={area.id}><td className="emphasis">{area.name}</td><td>{people.length}</td><td>{equipmentCount}</td></tr>
            })}</tbody></table>}
          {section === 'pendingNotes' && <table><thead><tr><th>Pendiente</th><th>Detalle</th><th>Estado</th></tr></thead>
            <tbody>{data.pendingNotes.filter((item) => matches([item.title, item.content, item.completed ? 'completado' : 'pendiente'], normalizedSearch)).map((item) => <tr key={item.id}><td className="emphasis">{item.title}</td><td className="note-content">{item.content || '—'}</td><td><StatusPill value={item.completed ? 'Completado' : 'Pendiente'} /></td></tr>)}</tbody></table>}
          {section === 'purchases' && <table><thead><tr><th>Equipo</th><th>Tipo</th><th>Fecha de compra</th><th>Proveedor</th><th>Costo</th><th>Vencimiento de garantía</th><th>Estado de garantía</th></tr></thead>
            <tbody>{data.equipment.filter((item) => matches([
              item.asset_tag, item.device_type, item.supplier, item.purchase_date, item.warranty_expiry_date,
              peopleById.get(item.person_id ?? '')?.name,
            ], normalizedSearch)).map((item) => {
              const warranty = warrantyStatus(item.warranty_expiry_date)
              return <tr key={item.id}>
                <td className="emphasis">{item.asset_tag}</td><td>{item.device_type}</td>
                <td>{formatDateOrDash(item.purchase_date)}</td><td>{item.supplier || '—'}</td>
                <td>{item.purchase_price === null ? '—' : formatCurrency(item.purchase_price)}</td>
                <td>{formatDateOrDash(item.warranty_expiry_date)}</td>
                <td><span className={`status-pill ${warranty.className}`}>{warranty.label}</span></td>
              </tr>
            })}</tbody></table>}
          {section === 'maintenance' && <table><thead><tr><th>Fecha</th><th>Equipo</th><th>Tipo</th><th>Trabajo realizado</th><th>Técnico</th><th>Costo</th><th>Próximo mantenimiento</th></tr></thead>
            <tbody>{data.maintenanceRecords.filter((item) => matches([
              equipmentById.get(item.equipment_id ?? '')?.asset_tag, item.maintenance_type, item.technician,
              item.description, item.maintenance_date, item.next_maintenance_date,
            ], normalizedSearch)).map((item) => <tr key={item.id}>
              <td>{formatDate(item.maintenance_date)}</td>
              <td className="emphasis">{equipmentById.get(item.equipment_id ?? '')?.asset_tag || 'Equipo eliminado'}</td>
              <td><StatusPill value={item.maintenance_type} /></td>
              <td className="note-content">{item.description}</td><td>{item.technician || '—'}</td>
              <td>{item.cost === null ? '—' : formatCurrency(item.cost)}</td>
              <td>{formatDateOrDash(item.next_maintenance_date)}</td>
            </tr>)}</tbody></table>}
          {visibleCount(section, data, normalizedSearch, areaNames, peopleById, equipmentById) === 0 && <div className="empty-state">No hay registros para mostrar.</div>}
        </div>}
      </section>
      <footer>La dirección IP y el mantenimiento se pueden actualizar aquí o desde la aplicación de inventario.</footer>
    </main>
    {selectedDetail && <div className="modal-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget) setSelectedDetail(null)
    }}>
      <section className="record-dialog" role="dialog" aria-modal="true" aria-labelledby="record-dialog-title">
        <div className="dialog-heading">
          <div>
            <p className="eyebrow">{selectedDetail.kind === 'equipment' ? 'DETALLES DEL EQUIPO' : 'DETALLES DE LA PERSONA'}</p>
            <h2 id="record-dialog-title">{selectedDetail.kind === 'equipment' ? selectedDetail.record.asset_tag : selectedDetail.record.name}</h2>
          </div>
          <button className="dialog-close" type="button" aria-label="Cerrar ventana" onClick={() => setSelectedDetail(null)}>×</button>
        </div>
        {selectedDetail.kind === 'equipment' ? <>
          <DetailGrid items={[
            ['Tipo de equipo', selectedDetail.record.device_type],
            [selectedDetail.record.device_type === 'Escritorio' || selectedDetail.record.device_type === 'Monitor' ? 'Marca del monitor' : 'Marca', selectedDetail.record.laptop_brand],
            ['Número de serie del monitor', selectedDetail.record.device_type === 'Escritorio' || selectedDetail.record.device_type === 'Monitor' ? selectedDetail.record.serial_number : null],
            ['Procesador', selectedDetail.record.processor],
            ['Memoria RAM', selectedDetail.record.memory_gb === null ? null : `${selectedDetail.record.memory_gb} GB`],
            ['Tarjeta gráfica', selectedDetail.record.graphics_card],
            ['Almacenamiento', selectedDetail.record.disk_capacity_gb === null
              ? selectedDetail.record.disk_type
              : `${selectedDetail.record.disk_capacity_gb} GB${selectedDetail.record.disk_type ? ` ${selectedDetail.record.disk_type}` : ''}`],
            ['Sistema operativo', selectedDetail.record.operating_system],
            ['Persona asignada', selectedEquipmentPerson?.name],
            ['Área', selectedEquipmentArea],
            ['Fecha de compra', selectedDetail.record.purchase_date ? formatDate(selectedDetail.record.purchase_date) : null],
            ['Proveedor', selectedDetail.record.supplier],
            ['Costo de compra', selectedDetail.record.purchase_price === null ? null : formatCurrency(selectedDetail.record.purchase_price)],
            ['Vencimiento de garantía', selectedDetail.record.warranty_expiry_date ? formatDate(selectedDetail.record.warranty_expiry_date) : null],
            ['Mantenimiento', selectedDetail.record.maintenance_done
              ? `Realizado${selectedDetail.record.last_maintenance_date ? ` — ${formatDate(selectedDetail.record.last_maintenance_date)}` : ''}`
              : 'Pendiente'],
            ['Estado', selectedDetail.record.status],
            ['Notas', selectedDetail.record.notes],
          ]} />
          <form className="ip-editor" onSubmit={(event) => { event.preventDefault(); void saveEquipmentIp() }}>
            <label htmlFor="equipment-ip">Dirección IP</label>
            <div className="ip-editor-controls">
              <input id="equipment-ip" value={ipDraft} onChange={(event) => setIpDraft(event.target.value)} placeholder="Ej. 192.168.1.25" maxLength={255} disabled={updatingEquipment !== null} />
              <button className="primary-button" type="submit" disabled={updatingEquipment !== null}>
                {updatingEquipment === selectedDetail.record.id ? 'Guardando…' : 'Guardar IP'}
              </button>
            </div>
          </form>
        </> : <>
          <DetailGrid items={[
            ['Correo', selectedDetail.record.email],
            ['Teléfono', selectedDetail.record.phone],
            ['Área', selectedDetail.record.area_id ? areaNames.get(selectedDetail.record.area_id) : null],
            ['Estado', selectedDetail.record.status],
          ]} />
          <section className="assigned-equipment">
            <h3>Equipos asignados</h3>
            {assignedEquipment.length
              ? <ul>{assignedEquipment.map((item) => (
                <li key={item.id}><strong>{item.asset_tag}</strong><span>{item.device_type} · IP: {item.ip_address || 'Sin IP'}</span></li>
              ))}</ul>
              : <p>Esta persona no tiene equipos asignados.</p>}
          </section>
        </>}
        {equipmentUpdateError && <p className="error-banner dialog-error" role="alert">{equipmentUpdateError}</p>}
      </section>
    </div>}
  </div>
}

function visibleCount(section: Section, data: PortalData, search: string, areas: Map<string, string>, people: Map<string, PortalData['people'][number]>, equipment: Map<string, PortalData['equipment'][number]>): number {
  if (section === 'equipment') return data.equipment.filter((item) => matches([item.asset_tag, item.ip_address, item.device_type, item.laptop_brand, item.serial_number, item.status, item.maintenance_done ? 'realizado' : 'pendiente', people.get(item.person_id ?? '')?.name], search)).length
  if (section === 'people') return data.people.filter((item) => matches([item.name, item.email, item.status, item.area_id ? areas.get(item.area_id) : ''], search)).length
  if (section === 'areas') return data.areas.filter((item) => matches([item.name], search)).length
  if (section === 'pendingNotes') return data.pendingNotes.filter((item) => matches([item.title, item.content, item.completed ? 'completado' : 'pendiente'], search)).length
  if (section === 'purchases') return data.equipment.filter((item) => matches([
    item.asset_tag, item.device_type, item.supplier, item.purchase_date, item.warranty_expiry_date,
    people.get(item.person_id ?? '')?.name,
  ], search)).length
  return data.maintenanceRecords.filter((item) => matches([
    equipment.get(item.equipment_id ?? '')?.asset_tag, item.maintenance_type, item.technician,
    item.description, item.maintenance_date, item.next_maintenance_date,
  ], search)).length
}

function sectionCount(section: Section, data: PortalData): number {
  if (section === 'equipment' || section === 'purchases') return data.equipment.length
  if (section === 'people') return data.people.length
  if (section === 'areas') return data.areas.length
  if (section === 'pendingNotes') return data.pendingNotes.length
  return data.maintenanceRecords.length
}

function warrantyStatus(expiryDate: string | null): { label: string; className: string } {
  if (!expiryDate) return { label: 'Sin fecha', className: 'muted' }
  const daysLeft = Math.ceil((Date.parse(`${expiryDate}T00:00:00Z`) - Date.parse(`${localDateString()}T00:00:00Z`)) / 86400000)
  if (daysLeft < 0) return { label: 'Vencida', className: 'expired' }
  if (daysLeft <= 30) return { label: 'Por vencer', className: 'pending' }
  return { label: 'Vigente', className: 'good' }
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

function DetailGrid({ items }: { items: Array<[string, string | number | null | undefined]> }) {
  return <dl className="detail-grid">{items.map(([label, value]) => (
    <div key={label}><dt>{label}</dt><dd>{value === null || value === undefined || value === '' ? '—' : value}</dd></div>
  ))}</dl>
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

function formatDateOrDash(value: string | null): string {
  return value ? formatDate(value) : '—'
}

function formatCurrency(value: number): string {
  return new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(value)
}
