import { useRef, useState } from 'react'
import { Tags } from 'lucide-react'
import ReservationActionPanel, { ReservationSummary } from '../components/ReservationActionPanel'
import { ROLE_LABELS, reservationError } from '../lib/reservasApi'
import { CATALOG_PAGE_SIZE } from '../lib/gestionApi'
import { CatalogSearch, GestionPager, useCatalogPage } from './GestionQuery'

const defaults = { ESTUDIANTE: ['2', '1'], DOCENTE: ['2', '2'] }

function durationLabel(minutes) {
  const hours = Math.floor(minutes / 60)
  const remaining = minutes % 60
  return [hours ? `${hours} h` : '', remaining ? `${remaining} min` : ''].filter(Boolean).join(' ') || '0 min'
}

function TypeEditor({ type, save, onClose, onSaved }) {
  const [code, setCode] = useState(type?.codigo || '')
  const [name, setName] = useState(type?.nombre || '')
  const [rules, setRules] = useState(() => type
    ? Object.fromEntries((type.reglas || []).map(r => [r.rol, [String(r.minutos_base / 60), String(r.minutos_extra / 60)]]))
    : defaults)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const pending = useRef(false)

  async function submit(event) {
    event.preventDefault()
    if (pending.current) return
    setError(null)
    try {
      const payload = Object.entries(rules).flatMap(([rol, [base, extra]]) => {
        if (!base) {
          if (Number(extra)) throw new Error('Indica el límite inicial antes de configurar una extensión.')
          return []
        }
        const baseMinutes = Number(base) * 60
        const extraMinutes = Number(extra || 0) * 60
        const minutos_base = Math.round(baseMinutes), minutos_extra = Math.round(extraMinutes)
        if (Math.abs(baseMinutes - minutos_base) > 0.005 || Math.abs(extraMinutes - minutos_extra) > 0.005 ||
          minutos_base < 1 || minutos_extra < 0 || minutos_base + minutos_extra > 1439) {
          throw new Error('Expresa los límites en horas y minutos completos. La suma debe ser inferior a 24 horas.')
        }
        return [{ rol, minutos_base, minutos_extra }]
      })
      pending.current = true
      setBusy(true)
      await save({ p_codigo: code.trim(), p_nombre: name.trim(), p_reglas: payload, p_nuevo: !type })
      onSaved()
    } catch (failure) { setError(failure) }
    finally { pending.current = false; setBusy(false) }
  }

  return <ReservationActionPanel title={type ? 'Editar tipo de producto' : 'Registrar tipo de producto'}
    formLabel="Reglas del tipo de producto" onSubmit={submit} onBack={onClose} busy={busy}
    confirmLabel={busy ? 'Guardando…' : 'Guardar tipo'} fieldsTitle="Datos y límites por rol"
    summary={<ReservationSummary title={type?.nombre || 'Límites de préstamo'} label="Detalle del tipo" icon={Tags} details={[
      type && { label: 'Código actual', value: <code>{type.codigo}</code> },
      { label: 'Duración', value: 'Las horas se aplican por reserva. Deja el límite inicial vacío para mantener un rol sin límite configurado.' },
    ]} />}>
    <fieldset className="gestion-roles" disabled={busy}><legend>Datos del tipo</legend>
      <label>Código del tipo<input required readOnly={!!type} maxLength={40} pattern="[A-Z][A-Z0-9_]*"
        value={code} onChange={event => setCode(event.target.value.toUpperCase())} placeholder="MICROSCOPIO" /></label>
      <label>Nombre del tipo<input required maxLength={100} value={name} onChange={event => setName(event.target.value)} /></label>
    </fieldset>
    {Object.entries(ROLE_LABELS).map(([role, label]) => {
      const [base = '', extra = ''] = rules[role] || []
      return <fieldset className="gestion-roles gestion-rule-editor" key={role} disabled={busy}><legend>{label}</legend>
        <div className="gestion-limits-columns">
          <label>Reserva normal (h)<input type="number" min={0} max={24} step="any" aria-label={`Horas iniciales para ${label}`} value={base}
            onChange={event => setRules({ ...rules, [role]: [event.target.value, extra] })} /></label>
          <label>Extensión (h)<input type="number" min={0} max={24} step="any" aria-label={`Horas adicionales para ${label}`} value={extra}
            onChange={event => setRules({ ...rules, [role]: [base, event.target.value] })} /></label>
        </div>
      </fieldset>
    })}
    {error && <p className="message error" role="alert">{reservationError(error)}</p>}
  </ReservationActionPanel>
}

export default function ProductTypes({ load, save, onSaved }) {
  const [target, setTarget] = useState(null)
  const [success, setSuccess] = useState(false)
  const [revision, setRevision] = useState(0)
  const { request, page, search, applySearch, goToPage } = useCatalogPage(load, revision)
  const types = request.data?.rows || []
  if (target) return <TypeEditor key={target.codigo || 'nuevo'} type={target.nuevo ? null : target} save={save}
    onClose={() => setTarget(null)} onSaved={() => {
      setTarget(null)
      setSuccess(true)
      setRevision(value => value + 1)
      onSaved()
    }} />
  return <section className="panel">
      <div className="reservas-section-heading"><h3>Tipos de producto y límites</h3>
        <button type="button" onClick={() => { setSuccess(false); setTarget({ nuevo: true }) }} disabled={request.loading}>Nuevo tipo</button></div>
      <CatalogSearch activeSearch={search} label="Buscar tipo de producto" placeholder="Nombre o código del tipo" onSearch={value => { applySearch(value); setTarget(null) }} />
      {success && <p role="status" className="message success">Tipo de producto guardado.</p>}
      {request.loading ? <p role="status">Cargando tipos…</p> : request.error ? <p className="message error" role="alert">{reservationError(request.error)}</p> :
        !types.length ? <p className="muted">{search ? 'No hay tipos que coincidan con la búsqueda.' : 'No hay tipos de producto registrados.'}</p> :
          <div className="gestion-type-cards">
            {types.map(type => <article className="gestion-type-card" key={type.codigo}>
              <header className="gestion-type-heading">
                <h4>{type.nombre}</h4>
                <button type="button" className="secondary small" aria-label={`Editar tipo ${type.nombre}`}
                  onClick={() => { setSuccess(false); setTarget(type) }}>Editar tipo</button>
              </header>
              {type.reglas?.length ? <ul className="gestion-role-limits" aria-label="Límites por rol">
                {type.reglas.map(rule => <li key={rule.rol}>
                  <h5>{ROLE_LABELS[rule.rol]}</h5>
                  <dl className="gestion-limits-columns">
                    <div className="gestion-limit">
                      <dt>Reserva normal</dt>
                      <dd>{durationLabel(rule.minutos_base)}</dd>
                    </div>
                    <div className="gestion-limit gestion-limit-extension">
                      <dt>Extensión</dt>
                      <dd>{rule.minutos_extra ? durationLabel(rule.minutos_extra) : 'Sin extensión'}</dd>
                    </div>
                  </dl>
                </li>)}
              </ul> : <p className="gestion-type-empty muted">Sin límites configurados</p>}
            </article>)}
          </div>}
      {!request.loading && !request.error && <GestionPager page={page} total={request.data?.total} pageSize={CATALOG_PAGE_SIZE} label="tipos" onPage={value => { goToPage(value); setTarget(null) }} />}
  </section>
}
