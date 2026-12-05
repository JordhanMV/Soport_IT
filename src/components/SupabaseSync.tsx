import { FormEvent, useEffect, useState } from 'react'
import { Button, Spinner } from '@fluentui/react-components'
import { Cloud20Regular } from '@fluentui/react-icons'
import { inventoryApi } from '../api'
import type { EquipmentConflictDetails, EquipmentConflictResolution, SupabaseAccount, SyncStatus } from '../shared/types'

export function SupabaseSync() {
  const [status, setStatus] = useState<SyncStatus>({ state: 'idle' })
  const [open, setOpen] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [inviteEmail, setInviteEmail] = useState('')
  const [accounts, setAccounts] = useState<SupabaseAccount[] | null>(null)
  const [accountsMessage, setAccountsMessage] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [inviting, setInviting] = useState(false)
  const [loadingAccounts, setLoadingAccounts] = useState(false)
  const [creating, setCreating] = useState(false)
  const [replacementAssetTag, setReplacementAssetTag] = useState('')

  useEffect(() => {
    const unsubscribe = inventoryApi.onSupabaseStatus(setStatus)
    inventoryApi.supabaseStatus().then(setStatus).catch(() => undefined)
    return unsubscribe
  }, [])

  async function signIn(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    const result = creating
      ? await inventoryApi.supabaseSignUp(email, password)
      : await inventoryApi.supabaseSignIn(email, password)
    setStatus(result)
    setPassword('')
    setBusy(false)
  }

  async function sync() {
    setBusy(true)
    setStatus({ state: 'syncing', email: status.email })
    setStatus(await inventoryApi.supabaseSync())
    setBusy(false)
  }

  async function resolveEquipmentConflict(resolution: EquipmentConflictResolution) {
    setBusy(true)
    try {
      const result = await inventoryApi.supabaseResolveEquipmentConflict(resolution)
      setStatus(result)
      if (result.state !== 'conflict' || result.conflict?.localId !== status.conflict?.localId) {
        setReplacementAssetTag('')
      }
    } catch (error) {
      setStatus({ ...status, message: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusy(false)
    }
  }

  async function signOut() {
    setBusy(true)
    setStatus(await inventoryApi.supabaseSignOut())
    setBusy(false)
  }

  async function inviteMember(event: FormEvent) {
    event.preventDefault()
    setInviting(true)
    const result = await inventoryApi.supabaseInviteMember(inviteEmail)
    setStatus(result)
    if (result.state !== 'error') setInviteEmail('')
    setInviting(false)
  }

  async function loadAccounts() {
    setLoadingAccounts(true)
    setAccountsMessage(undefined)
    try {
      const result = await inventoryApi.supabaseListAccounts()
      if (result.state === 'success') setAccounts(result.accounts)
      else setAccountsMessage(result.message)
    } catch (error) {
      setAccountsMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setLoadingAccounts(false)
    }
  }

  return <>
    <Button
      size="small"
      appearance="subtle"
      icon={status.state === 'syncing' ? <Spinner size="tiny" /> : <Cloud20Regular />}
      onClick={() => setOpen(true)}
    >
      {status.state === 'synced' ? 'Sincronizado' : 'Nube'}
    </Button>
    {open && <div className="modal-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget) setOpen(false)
    }}>
      <section className={`record-modal record-modal--small${status.state === 'conflict' ? ' record-modal--sync-conflict' : ''}`} role="dialog" aria-modal="true" aria-labelledby="sync-title">
        <h2 id="sync-title">Sincronización con Supabase</h2>
        <p className="modal-subtitle">Los datos locales siguen disponibles sin conexión.</p>
        {status.state === 'signed-in' || status.state === 'synced' || status.state === 'syncing' || status.state === 'conflict' || (status.state === 'error' && Boolean(status.email)) ? <>
          <p className="sync-account">Cuenta: <strong>{status.email || 'Usuario conectado'}</strong></p>
          <p className="sync-account">Acceso: {status.role === 'admin' ? 'Administrador' : 'Miembro del equipo'}</p>
          <p className="sync-account">La sincronización es automática al guardar cambios y cada minuto.</p>
          {status.synchronizedAt && <p className="sync-account">Última sincronización: {new Date(status.synchronizedAt).toLocaleString()}</p>}
          {status.message && <p className={status.state === 'error' || status.state === 'conflict' ? 'modal-error' : 'sync-account'} role={status.state === 'error' || status.state === 'conflict' ? 'alert' : 'status'}>{status.message}</p>}
          {status.state === 'conflict' && status.conflict && <section className="sync-conflict" aria-label="Resolver equipo repetido">
            <p>Compara los dos registros con el identificador <strong>{status.conflict.assetTag}</strong>.</p>
            <div className="sync-conflict__items">
              <EquipmentConflictCard title="Este equipo (computadora)" details={status.conflict.local} />
              <EquipmentConflictCard title="Equipo compartido (portal)" details={status.conflict.remote} />
            </div>
            <Button appearance="primary" disabled={busy} onClick={() => void resolveEquipmentConflict({ action: 'same' })}>
              Es el mismo equipo: actualizar solo los campos distintos
            </Button>
            <form className="sync-conflict__rename" onSubmit={(event) => {
              event.preventDefault()
              void resolveEquipmentConflict({ action: 'different', assetTag: replacementAssetTag })
            }}>
              <label className="form-field">No es el mismo equipo. Nuevo identificador
                <input required value={replacementAssetTag} onChange={(event) => setReplacementAssetTag(event.target.value)} />
              </label>
              <Button type="submit" appearance="secondary" disabled={busy}>Cambiar identificador y continuar</Button>
            </form>
            <Button appearance="subtle" disabled={busy} onClick={() => void resolveEquipmentConflict({ action: 'cancel' })}>
              Cancelar sincronización
            </Button>
          </section>}
          {status.role === 'admin' && <form onSubmit={inviteMember} className="invite-form">
            <label className="form-field">Invitar integrante por correo
              <input required type="email" value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} placeholder="persona@empresa.com" />
            </label>
            <Button type="submit" appearance="secondary" disabled={inviting}>
              {inviting ? 'Enviando…' : 'Enviar invitación'}
            </Button>
          </form>}
          {status.role === 'admin' && <>
            <Button appearance="secondary" disabled={loadingAccounts} onClick={() => void loadAccounts()}>
              {loadingAccounts ? 'Cargando cuentas…' : accounts ? 'Actualizar cuentas' : 'Ver cuentas registradas'}
            </Button>
            {accountsMessage && <p className="modal-error" role="alert">{accountsMessage}</p>}
            {accounts && <section className="account-list-section" aria-label="Cuentas registradas en Supabase">
              <p className="sync-account">{accounts.length} cuentas en este proyecto</p>
              <ul className="account-list">
                {accounts.length ? accounts.map((account) => <li key={account.id}>
                  <strong>{account.email || 'Cuenta sin correo'}</strong>
                  <span>{account.emailConfirmedAt ? 'Correo confirmado' : 'Pendiente de confirmar'}</span>
                  <span>Creada: {new Date(account.createdAt).toLocaleDateString()}</span>
                  <span>Último acceso: {account.lastSignInAt ? new Date(account.lastSignInAt).toLocaleString() : 'Nunca'}</span>
                </li>) : <li>No hay cuentas registradas.</li>}
              </ul>
            </section>}
          </>}
          <div className="form-actions">
            <Button type="button" appearance="secondary" disabled={busy || status.state === 'syncing'} onClick={() => void signOut()}>Cerrar sesión</Button>
            <Button type="button" appearance="primary" disabled={busy || status.state === 'syncing' || status.state === 'conflict'} onClick={() => void sync()}>
              {busy || status.state === 'syncing' ? 'Sincronizando…' : 'Sincronizar ahora'}
            </Button>
          </div>
        </> : <form onSubmit={signIn}>
          <div className="form-grid sync-login">
            <label className="form-field span-2">Correo <input required type="email" value={email} onChange={(event) => setEmail(event.target.value)} /></label>
            <label className="form-field span-2">Contraseña <input required type="password" value={password} onChange={(event) => setPassword(event.target.value)} /></label>
          </div>
          {status.message && <p className="modal-error">{status.message}</p>}
          <div className="form-actions">
            <Button type="button" appearance="secondary" onClick={() => setOpen(false)}>Cancelar</Button>
            <Button type="button" appearance="secondary" disabled={busy} onClick={() => setCreating((value) => !value)}>
              {creating ? 'Ya tengo cuenta' : 'Crear cuenta'}
            </Button>
            <Button type="submit" appearance="primary" disabled={busy}>
              {busy ? 'Conectando…' : creating ? 'Registrarme' : 'Iniciar sesión'}
            </Button>
          </div>
        </form>}
      </section>
    </div>}
  </>
}

function EquipmentConflictCard({ title, details }: { title: string; details: EquipmentConflictDetails }) {
  return <article className="sync-conflict__card">
    <h3>{title}</h3>
    <dl>
      <dt>Tipo / marca</dt><dd>{[details.deviceType, details.laptopBrand].filter(Boolean).join(' / ') || '—'}</dd>
      <dt>Número de serie</dt><dd>{details.serialNumber || '—'}</dd>
      <dt>IP</dt><dd>{details.ipAddress || '—'}</dd>
      <dt>Procesador</dt><dd>{details.processor || '—'}</dd>
      <dt>Memoria</dt><dd>{details.memoryGb === null ? '—' : `${details.memoryGb} GB`}</dd>
      <dt>Disco</dt><dd>{details.diskCapacityGb === null ? '—' : `${details.diskCapacityGb} GB`}</dd>
      <dt>Mantenimiento</dt><dd>{details.maintenanceDone ? `Realizado${details.lastMaintenanceDate ? ` (${details.lastMaintenanceDate})` : ''}` : 'No registrado'}</dd>
    </dl>
  </article>
}
