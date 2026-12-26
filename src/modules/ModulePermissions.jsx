import { useRef, useState } from 'react'
import { Shield } from 'lucide-react'
import { ReservationActionButtons, ReservationActionLayout, ReservationSummary } from '../components/ReservationActionPanel'
import { ROLE_LABELS, reservationError } from '../lib/reservasApi'
import { useRequest } from '../lib/useRequest'

function RoleModulesEditor({ api, role, onSaved, onBusyChange }) {
  const [draft, setDraft] = useState(null)
  const [revision, setRevision] = useState(0)
  const [saving, setSaving] = useState(false)
  const [success, setSuccess] = useState(false)
  const [error, setError] = useState(null)
  const pending = useRef(false)
  const request = useRequest(async () => {
    const [catalog, allowed] = await Promise.all([api.moduleCatalog(), api.moduleAccess(role)])
    return { catalog, allowed }
  }, [api, role, revision])
  const saved = request.data?.allowed || []
  const selected = draft ?? saved
  const dirty = saved.length !== selected.length || saved.some(id => !selected.includes(id))

  function reload() {
    setDraft(null)
    setError(null)
    setRevision(value => value + 1)
  }

  async function submit(event) {
    event.preventDefault()
    if (!dirty || pending.current) return
    pending.current = true
    setSaving(true)
    onBusyChange(true)
    setError(null)
    setSuccess(false)
    try {
      await api.saveModuleAccess(role, selected, saved)
      reload()
      setSuccess(true)
      onSaved()
    } catch (failure) { setError(failure) }
    finally { pending.current = false; setSaving(false); onBusyChange(false) }
  }

  return <>
    {success && <p className="message success" role="status">Permisos del rol actualizados.</p>}
    {request.loading ? <p role="status">Cargando permisos…</p>
      : request.error ? <div className="message error" role="alert">
        <p>{reservationError(request.error)}</p><button type="button" className="secondary small" onClick={reload}>Reintentar</button>
      </div> : <form className="reservas-dialog-form" aria-label="Permisos por módulo del rol" onSubmit={submit}>
        <fieldset className="gestion-module-permissions" disabled={saving} aria-label="Módulos habilitados">
          {request.data?.catalog.map(module => {
            const fixed = module.id === 'gestion' && role !== 'PERSONAL'
            return <label key={module.id} className="gestion-check">
              <input type="checkbox" checked={selected.includes(module.id)} disabled={fixed}
                onChange={event => {
                  setSuccess(false)
                  setDraft(event.target.checked ? [...selected, module.id] : selected.filter(id => id !== module.id))
                }} />
              <span>{module.nombre}{fixed && <small className="gestion-secondary">
                {role === 'ADMINISTRADOR' ? 'Acceso permanente' : 'Solo personal y administradores'}
              </small>}</span>
            </label>
          })}
        </fieldset>
        {error && <div className="message error" role="alert">
          <p>{reservationError(error)}</p>
          {error.code === '40001' && <button type="button" className="secondary small" onClick={reload}>Recargar permisos</button>}
        </div>}
        <ReservationActionButtons busy={saving} confirmDisabled={!dirty}
          confirmLabel={saving ? 'Guardando…' : 'Guardar permisos del rol'} />
      </form>}
  </>
}

export default function ModulePermissions({ api, onSaved }) {
  const [role, setRole] = useState('ESTUDIANTE')
  const [saving, setSaving] = useState(false)
  return <section className="panel reservas-action-panel">
    <h3>Permisos por módulo</h3>
    <ReservationActionLayout fieldsTitle="Módulos del rol" summary={
      <ReservationSummary title="Acceso por rol" label="Configuración del rol" icon={Shield}>
        <label className="reservation-summary-control">Rol
          <select value={role} disabled={saving} onChange={event => setRole(event.target.value)}>
            {Object.entries(ROLE_LABELS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
      </ReservationSummary>
    }>
      <RoleModulesEditor key={role} api={api} role={role} onSaved={onSaved} onBusyChange={setSaving} />
    </ReservationActionLayout>
  </section>
}
