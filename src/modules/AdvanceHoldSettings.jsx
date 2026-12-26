import { useRef, useState } from 'react'
import { Clock3, RefreshCw } from 'lucide-react'
import { ReservationActionButtons, ReservationActionLayout, ReservationSummary } from '../components/ReservationActionPanel'
import { reservationError, ROLE_LABELS } from '../lib/reservasApi'
import { useRequest } from '../lib/useRequest'

function HoldEditor({ role, initialMinutes, onSave }) {
  const label = ROLE_LABELS[role]
  const [minutes, setMinutes] = useState(initialMinutes)
  const [value, setValue] = useState(String(initialMinutes))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [saved, setSaved] = useState(false)
  const pending = useRef(false)

  async function submit(event) {
    event.preventDefault()
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError(null)
    setSaved(false)
    try {
      const updated = await onSave(role, Number(value), minutes)
      setMinutes(updated)
      setValue(String(updated))
      setSaved(true)
    } catch (failure) {
      setError(failure)
    } finally {
      setBusy(false)
      pending.current = false
    }
  }

  return <form className="gestion-hold-editor" aria-label={`Bloqueo para ${label}`} onSubmit={submit}>
    <h4>{label}</h4>
    <label>Bloqueo mínimo en minutos<input required type="number" min="1" step="1" value={value} disabled={busy}
      onChange={event => { setValue(event.target.value); setSaved(false) }} /></label>
    {saved && <p className="message success" role="status">Duración guardada.</p>}
    {error && <p role="alert" className="message error">{reservationError(error)}</p>}
    <ReservationActionButtons busy={busy} confirmDisabled={Number(value) === minutes}
      confirmLabel={busy ? 'Guardando…' : 'Guardar duración'} />
  </form>
}

export default function AdvanceHoldSettings({ api }) {
  const [revision, setRevision] = useState(0)
  const request = useRequest(() => api.advanceHoldsByRole(), [api, revision])
  const durations = new Map(request.data?.map(row => [row.rol, row.minutos]))

  return <section className="panel reservas-action-panel">
    <div className="reservas-section-heading">
      <h3>Bloqueo anticipado por rol</h3>
      <button type="button" className="secondary small" disabled={request.loading}
        onClick={() => setRevision(value => value + 1)}><RefreshCw size={14} aria-hidden="true" />Actualizar</button>
    </div>
    <ReservationActionLayout fieldsTitle="Duración por rol" summary={<ReservationSummary
      title="Bloqueo anticipado" label="Regla de bloqueo" icon={Clock3} details={[
        { label: 'Cómo se cuenta', value: 'Desde el inicio de la reserva.' },
        { label: 'Cuándo se aplica', value: 'Al crear una reserva o reprogramar su hora de inicio.' },
      ]} />}>
      {request.loading ? <p role="status">Cargando duración por rol…</p> : request.error ?
        <p role="alert" className="message error">{reservationError(request.error)}</p> :
        <div className="gestion-hold-grid">
          {Object.keys(ROLE_LABELS).filter(role => durations.has(role)).map(role =>
            <HoldEditor key={role} role={role} initialMinutes={durations.get(role)} onSave={api.saveAdvanceHold} />)}
        </div>}
    </ReservationActionLayout>
  </section>
}
