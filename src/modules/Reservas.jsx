import { useEffect, useRef, useState } from 'react'
import Dialog from '../components/ReservationModal'
import { QRCodeSVG } from 'qrcode.react'
import { CalendarDays, Search, RefreshCw, Clock3, X, Pencil, Ban, Laptop, Trash2, Projector, Camera, Cable, Plug, Package, ClipboardList, History, UserRound } from 'lucide-react'
import { supabase, isConfigured } from '../lib/supabase'
import { buildPeriod, buildReservationPeriod, periodFields, formatPeriod, reservationError, createReservasApi, equipmentTypes, ROLE_LABELS, canReserve, canViewHistory, canDelete, isKnownRole } from '../lib/reservasApi'
import { useRequest } from '../lib/useRequest'
import DatePicker from '../components/DatePicker'
import TimePicker from '../components/TimePicker'
import { assertBookableStart, ecuadorDate, ecuadorDateTime, minuteAfter } from '../lib/reservationDates'
import { reservationQr } from '../components/ReservationLookup'
import ReservationActionPanel, { ReservationSummary } from '../components/ReservationActionPanel'
import './reservas.css'

const api = createReservasApi(supabase)
const productIcons = { PROYECTOR: Projector, LAPTOP: Laptop, CAMARA: Camera, CABLE: Cable, ADAPTADOR: Plug }
const emptyPeriod = { date: '', start: '', end: '' }
const emptyFilters = { type: '', equipment: '', requester: '', from: '', until: '', status: '' }
const presetPeriods = [
  ['07:00', '09:00'], ['09:00', '11:00'], ['11:00', '13:00'],
  ['13:00', '15:00'], ['15:00', '17:00'], ['17:00', '19:00'], ['18:00', '20:00'],
]

function reservationRule(types, type, role) {
  return types.find(item => item.codigo === type)?.reglas?.find(rule => rule.rol === role)
}

function timeInMinutes(time) {
  const [hour, minute] = time.split(':').map(Number)
  return hour * 60 + minute
}

function limitEnd(start, end, rule) {
  if (!rule) return end
  const limit = Math.min(timeInMinutes(end), timeInMinutes(start) + rule.minutos_base)
  return `${String(Math.floor(limit / 60)).padStart(2, '0')}:${String(limit % 60).padStart(2, '0')}`
}

function ErrorNotice({ error, onRetry }) {
  return <div className="message error" role="alert"><p>{reservationError(error)}</p>{onRetry && <button type="button" className="secondary small" onClick={onRetry}><RefreshCw size={14} /> Reintentar</button>}</div>
}

function useEcuadorClock() {
  const [clock, setClock] = useState(ecuadorDateTime)
  useEffect(() => {
    let timer
    function tick() {
      setClock(ecuadorDateTime())
      timer = setTimeout(tick, 60000 - Date.now() % 60000)
    }
    tick()
    return () => clearTimeout(timer)
  }, [])
  return clock
}

function PeriodInputs({ value, onChange, disabled = false }) {
  const clock = useEcuadorClock()
  return <div className="reservas-period-fields">
    <DatePicker minimum={clock.date} value={value.date} disabled={disabled} onChange={date => onChange({ ...value, date })} />
    <TimePicker label="Hora inicial" minuteLabel="Minutos de inicio" value={value.start} disabled={disabled}
      min={value.date === clock.date ? clock.time : undefined} onChange={start => onChange({ ...value, start })} />
    <TimePicker label="Hora final" minuteLabel="Minutos de fin" value={value.end} disabled={disabled}
      min={value.start ? minuteAfter(value.start) : undefined} onChange={end => onChange({ ...value, end })} />
  </div>
}

function Status({ state, released }) {
  const states = {
    PENDIENTE: ['is-pending', 'Pendiente'],
    ACTIVA: ['is-active', 'Entregada'],
    CANCELADA: ['is-cancelled', 'Cancelada'],
  }
  const [style, label] = released ? ['is-active', 'Devuelta'] : states[state] || ['is-cancelled', state]
  return <span className={`reservas-status ${style}`}>{label}</span>
}

function ReservationQrCode({ row, userId }) {
  const code = reservationQr(row.id, row.usuario_id || userId)
  return <>
    <QRCodeSVG value={code} size={224} marginSize={4} role="img" aria-label="Código QR de la reserva" />
    <p>Muestra el QR al personal del laboratorio. También puedes indicar tu nombre.</p>
    <code className="reservas-qr-code">{code}</code>
  </>
}

function ReservationQrDialog({ row, userId, onClose }) {

  return <Dialog title="QR de la reserva" onClose={onClose}>
    <div className="reservas-qr">
      <p><strong>{row.equipo_nombre}</strong> · {formatPeriod(row.inicio, row.fin)}</p>
      <ReservationQrCode row={row} userId={userId} />
    </div>
  </Dialog>
}

function PendingDialog({ row, product, userId, onClose, onView }) {
  return <Dialog title="Solicitud registrada" onClose={onClose}>
    <div className="reservas-dialog-form">
      <div className="reservas-summary"><strong>{product.nombre}</strong><span>{formatPeriod(row.inicio, row.fin)}</span><code>{row.id}</code></div>
      <p>Tu cupo está apartado. El personal asignará una unidad cuando retires el producto.</p>
      <div className="reservas-qr"><ReservationQrCode row={row} userId={userId} /></div>
      <div className="reservas-dialog-actions"><button className="secondary" type="button" onClick={onClose}>Listo</button><button type="button" onClick={onView}>Ver mis reservas</button></div>
    </div>
  </Dialog>
}

export function ReservationAction({ selection, onClose, onSaved, onConflict, api: actions = api }) {
  const { mode, row, product, period, rule, instant, managed } = selection
  const clock = useEcuadorClock()
  const originalStart = periodFields(row?.inicio || period?.p_inicio)
  const originalEnd = periodFields(row?.fin || period?.p_fin)
  const [draft, setDraft] = useState(originalStart.date ? { date: originalStart.date, start: originalStart.time, end: originalEnd.time } : emptyPeriod)
  const [activity, setActivity] = useState(managed ? row.actividad : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const submitting = useRef(false)
  const [extensionRevision, setExtensionRevision] = useState(0)
  const isExtension = mode === 'extend'
  const extension = useRequest(() => api.occupied(row.equipo_id), [row?.id, row?.equipo_id, extensionRevision], isExtension)
  const previousEnd = isExtension ? periodFields(row.fin) : null
  const followingStart = isExtension ? (extension.data || []).reduce((earliest, slot) => {
    const start = Date.parse(slot.inicio)
    return slot.id !== row.id && start >= Date.parse(row.fin) && start < earliest ? start : earliest
  }, Infinity) : Infinity
  const nextReservation = Number.isFinite(followingStart) ? periodFields(followingStart) : null
  const dayEnd = nextReservation?.date === previousEnd?.date ? nextReservation?.time || '23:59' : '23:59'
  const maxExtension = isExtension && rule && previousEnd.date === originalStart.date
    ? limitEnd(originalStart.time, dayEnd, { minutos_base: rule.minutos_base + rule.minutos_extra }) : dayEnd
  const minExtension = isExtension ? minuteAfter(previousEnd.time) : ''
  const extensionReady = !isExtension || (extension.data && !extension.error && previousEnd.date === originalStart.date && minExtension <= maxExtension)
  const title = { create: 'Solicitar reserva', modify: 'Modificar reserva', extend: 'Extender reserva', cancel: 'Cancelar reserva', delete: 'Eliminar reserva' }[mode]
  const confirmLabel = { create: 'Enviar solicitud', modify: 'Guardar cambios', extend: 'Confirmar extensión', cancel: 'Sí, cancelar reserva', delete: 'Sí, eliminar reserva' }[mode]
  async function submit(event) {
    event.preventDefault()
    if (submitting.current) return
    setError(null)
    try {
      let nextPeriod
      if (mode === 'modify' || selection.editable) {
        const samePeriod = managed && draft.date === originalStart.date
          && draft.start === originalStart.time && draft.end === originalEnd.time
        nextPeriod = samePeriod ? { p_inicio: row.inicio, p_fin: row.fin } : buildReservationPeriod(draft)
      }
      if (instant) {
        const now = ecuadorDateTime()
        if (now.date !== draft.date || now.time >= draft.end) throw new Error('Elige una nueva hora de devolución o vuelve al calendario.')
        nextPeriod = buildReservationPeriod({ ...draft, start: now.time })
      }
      if (isExtension) {
        if (!extensionReady || draft.end < minExtension || draft.end > maxExtension) {
          throw new Error('Elige una hora de fin disponible. La siguiente reserva conserva su horario.')
        }
        nextPeriod = buildPeriod({ date: previousEnd.date, start: previousEnd.time, end: draft.end })
      }
      if (mode === 'create') {
        const requested = nextPeriod || period
        const start = periodFields(requested.p_inicio)
        assertBookableStart(start.date, start.time)
        if (rule && (Date.parse(requested.p_fin) - Date.parse(requested.p_inicio)) / 60000 > rule.minutos_base) {
          throw new Error(`El máximo inicial para este producto es de ${rule.minutos_base} minutos.`)
        }
      }
      if ((mode === 'create' || (mode === 'modify' && managed)) && !activity.trim()) throw new Error('Describe la actividad académica para la que necesitas el producto.')
      submitting.current = true
      setBusy(true)
      let saved
      switch (mode) {
        case 'create':
          saved = await actions.create({ p_producto_id: product.id, ...(nextPeriod || period), p_actividad: activity.trim() })
          break
        case 'modify':
          saved = managed
            ? await actions.manageModify(row.id, nextPeriod, activity.trim())
            : await actions.modify(row.id, nextPeriod)
          break
        case 'extend':
          saved = await actions.extend(row.id, nextPeriod.p_fin)
          break
        case 'delete':
          await actions.remove(row.id)
          saved = row
          break
        default:
          saved = await actions.cancel(row.id)
      }
      onSaved(saved, mode)
    } catch (failure) {
      if (isExtension && failure.code === '23P01') {
        setError(new Error('Hay una reserva posterior que ocupa ese tramo. Se conservaron ambos horarios.'))
        setExtensionRevision(value => value + 1)
      } else setError(failure)
      if (failure.code === '23P01') onConflict()
    } finally { submitting.current = false; setBusy(false) }
  }
  const fieldsTitle = { create: 'Datos de la solicitud', modify: 'Datos de la reserva',
    extend: 'Nuevo horario', cancel: 'Confirmación', delete: 'Confirmación' }[mode]
  return <ReservationActionPanel title={title} onSubmit={submit} onBack={onClose} busy={busy}
    confirmLabel={busy ? 'Procesando…' : confirmLabel} confirmDisabled={!extensionReady}
    fieldsTitle={fieldsTitle}
    summary={<ReservationSummary title={product?.nombre || row.equipo_nombre} details={[
      row?.solicitante_nombre && { label: 'Solicitante', value: row.solicitante_nombre, icon: UserRound },
      { label: 'Horario de Ecuador', icon: Clock3,
        value: instant ? `Inicio inmediato · ${clock.time}` : formatPeriod(period?.p_inicio || row.inicio, period?.p_fin || row.fin) },
      row?.codigo_inventario && { label: 'Código de inventario', value: <code>{row.codigo_inventario}</code> },
      row && { label: 'ID de reserva', value: <code>{row.id}</code> },
    ]} />}>
    {instant && <TimePicker label="Hora final" minuteLabel="Minutos de fin" value={draft.end}
      disabled={busy} min={minuteAfter(clock.time)} max={limitEnd(clock.time, instant.latestEnd, rule)}
      onChange={end => setDraft({ ...draft, end })} />}
    {selection.editable && <PeriodInputs value={draft} onChange={setDraft} disabled={busy} />}
    {mode === 'create' && <><label>Actividad académica<textarea required maxLength="500" rows="4" autoComplete="off" disabled={busy} value={activity} onChange={e => setActivity(e.target.value)} placeholder="Ej.: presentación del proyecto de Ingeniería de Software" /></label>{!instant && <p className="hint">Si eliges una hora futura, se aplica el bloqueo configurado por el laboratorio. Tu hora de devolución es la que seleccionaste.</p>}</>}
    {isExtension && <>
      {extension.loading && <p role="status">Comprobando la siguiente reserva…</p>}
      {extension.error && <ErrorNotice error={extension.error} onRetry={() => setExtensionRevision(value => value + 1)} />}
      {extension.data && (extensionReady ?
        <><TimePicker label="Nueva hora final" minuteLabel="Minutos de extensión" value={draft.end} disabled={busy}
          min={minExtension} max={maxExtension} onChange={end => setDraft({ ...draft, end })} />
          <p className="hint">Puedes extender hasta las {maxExtension}. La siguiente reserva conserva su horario.</p></> :
        <p className="hint">No hay margen para extender esta reserva sin afectar el horario siguiente o el límite del préstamo.</p>)}
    </>}
    {(mode === 'create' || mode === 'extend' || mode === 'modify') && rule &&
      <p className="hint">Límite inicial: {rule.minutos_base} min · extensión máxima: {rule.minutos_extra} min.</p>}
    {mode === 'modify' && managed && <label>Actividad académica<textarea required maxLength={500} rows={3}
      disabled={busy} value={activity} onChange={event => setActivity(event.target.value)} /></label>}
    {mode === 'modify' && <><PeriodInputs value={draft} onChange={setDraft} disabled={busy} /><p className="hint">El identificador se conserva. Si el nuevo horario está ocupado, tu reserva original se mantiene.</p></>}
    {mode === 'delete' && <p>¿Confirmas que quieres eliminar esta reserva? Se retirará del historial.{row.estado !== 'CANCELADA' && ' Se liberará el cupo de la reserva.'}</p>}
    {mode === 'cancel' && <p>¿Confirmas que quieres cancelar esta reserva? Se liberará el cupo y el registro se conservará en el historial.</p>}
    {error && <ErrorNotice error={error} />}
  </ReservationActionPanel>
}

function occupiedOnDate(reservations, date) {
  return reservations.flatMap(({ inicio, fin }) => {
    const start = periodFields(inicio)
    // The free periods use whole minutes, including for reservations created with seconds.
    const waitingForReturn = fin === 'infinity'
    const end = waitingForReturn ? null : periodFields(Math.ceil(Date.parse(fin) / 60000) * 60000)
    if (date < start.date || (end && date > end.date)) return []
    const from = date === start.date ? start.time : '00:00'
    const until = date === end?.date ? end.time : '24:00'
    return from < until ? [{ start: from, end: until, waitingForReturn }] : []
  }).sort((a, b) => a.start.localeCompare(b.start))
}

function freePeriods(busy, start) {
  const periods = []
  const end = '23:59'
  for (const slot of busy) {
    if (start < slot.start) periods.push({ start, end: slot.start })
    if (slot.end > start) start = slot.end
  }
  if (start < end) periods.push({ start, end })
  return periods
}

function fitsAdvanceHold(reservations, date, start, now, minutes) {
  if (date === now.date && start === now.time) return true
  const from = Date.parse(`${date}T${start}:00-05:00`)
  const until = from + minutes * 60 * 1000
  return !reservations.some(({ inicio, fin }) =>
    Date.parse(inicio) < until && (fin === 'infinity' || Date.parse(fin) > from))
}

function ProductCalendar({ selection, version, onClose, onSelect, role }) {
  const { product, date: preferredDate, rule } = selection
  const unitId = product.unidades.find(unit => unit.habilitado).id
  const clock = useEcuadorClock()
  const [selectedDate, setSelectedDate] = useState(preferredDate)
  const [selectionError, setSelectionError] = useState('')
  const [retry, setRetry] = useState(0)
  const date = selectedDate >= clock.date ? selectedDate : clock.date
  const request = useRequest(async () => {
    const [occupied, minutes] = await Promise.all([api.occupied(unitId), api.advanceHold()])
    return { occupied, minutes }
  }, [unitId, version, retry, clock.date, clock.time], true, true)
  const { occupied = [], minutes } = request.data || {}
  const busy = occupiedOnDate(occupied, date)
  const enabled = product.habilitado && product.roles_permitidos.includes(role) &&
    (!product.disponible_desde || date >= product.disponible_desde) &&
    (!product.disponible_hasta || date <= product.disponible_hasta)
  function periodsFor(now) {
    if (!enabled || !request.data || date < now.date) return []
    return freePeriods(busy, date === now.date ? now.time : '00:00')
      .filter(period => fitsAdvanceHold(occupied, date, period.start, now, minutes))
  }
  const available = periodsFor(clock)
  const presets = presetPeriods.filter(([start, end]) =>
    limitEnd(start, end, rule) === end && fitsAdvanceHold(occupied, date, start, clock, minutes) &&
    available.some(period => period.start <= start && period.end >= end))
  function choose(slot, preset) {
    const now = ecuadorDateTime()
    const current = periodsFor(now)
    const free = preset
      ? current.find(period => period.start <= slot.start && period.end >= slot.end)
      : current.find(period => period.end === slot.end && period.start >= slot.start)
    if (!free || (preset && !fitsAdvanceHold(occupied, date, slot.start, now, minutes))) {
      setSelectionError('Ese turno ya comenzó o no está disponible. Elige otro horario.')
      return
    }
    const selected = preset ? slot : { ...free, end: limitEnd(free.start, free.end, rule) }
    const period = buildReservationPeriod({ date, ...selected })
    onSelect({ mode: 'create', product, period, rule, editable: true })
  }
  function reserveNow() {
    const now = ecuadorDateTime()
    const free = date === now.date && periodsFor(now).find(period => period.start === now.time)
    if (!free) {
      setSelectionError('No hay cupo para reservar en este momento.')
      return
    }
    const end = limitEnd(free.start, free.end, { minutos_base: Math.min(rule?.minutos_base ?? 120, 120) })
    const period = buildReservationPeriod({ date, start: now.time, end })
    onSelect({ mode: 'create', product, period, rule, instant: { latestEnd: free.end } })
  }
  function slotButton(slot, preset) {
    const { start, end } = slot
    return <button className="secondary small" key={start} type="button" onClick={() => choose(slot, preset)}
      aria-label={`Reservar de ${start} a ${end}`}>{start}–{end}</button>
  }
  const customPeriods = available.filter(period => !presets.some(([start, end]) => period.start === start && period.end === end))
  return <Dialog title={`Calendario de ${product.nombre}`} onClose={onClose} className="reservas-calendar-dialog">
    <div className="reservas-calendar-layout">
    <div className="reservas-calendar-month"><DatePicker inline label="Días del producto" value={date} minimum={clock.date} onChange={day => {
        setSelectedDate(day)
        setSelectionError('')
      }}
      isOccupied={day => occupiedOnDate(occupied, day).length > 0} /></div>
    {request.loading && !request.data ? <p role="status">Cargando horarios…</p> : request.error ? <ErrorNotice error={request.error} onRetry={() => setRetry(value => value + 1)} /> :
      <div className="reservas-calendar-details">
        <p role="status" className="reservas-calendar-day"><CalendarDays size={16} aria-hidden="true" /><time dateTime={date}>{date}</time><span>Hora de Ecuador</span></p>
        <section className="reservas-calendar-busy" aria-label="Horarios ocupados"><h3>Horarios ocupados</h3>
          <p>{busy.length ? busy.map(slot => slot.waitingForReturn ? `${slot.start} hasta la devolución` : `${slot.start}–${slot.end}`).join(' · ') : 'Hay cupo durante todo el día.'}</p>
        </section>
        <section className="reservas-calendar-free" aria-label="Horarios disponibles"><h3>Horarios disponibles</h3>
          <p className="hint">Las reservas anticipadas apartan un cupo durante al menos {minutes} min. La devolución registrada libera el cupo.</p>
          {date === clock.date && available.some(period => period.start === clock.time) &&
            <button type="button" className="secondary small" onClick={reserveNow}>Reservar ahora</button>}
          {presets.length > 0 && <div className="reservas-calendar-periods" aria-label="Turnos predefinidos de dos horas">
            {presets.map(([start, end]) => slotButton({ start, end }, true))}
          </div>}
          {customPeriods.length > 0 && <details className="reservas-calendar-custom" key={date} open={presets.length ? undefined : true}>
            <summary>Elegir otro horario</summary>
            <div className="reservas-calendar-periods">{customPeriods.map(slot => slotButton(slot, false))}</div>
          </details>}
          {!available.length && <p>{enabled ? 'No quedan tramos disponibles para esta fecha.' : 'El producto no admite reservas para tu cuenta en esta fecha.'}</p>}
          {selectionError && <p className="message error" role="alert">{selectionError}</p>}
        </section>
      </div>}
    </div>
  </Dialog>
}

function StatusBadge({ available }) {
  return <span className={`reservas-status ${available ? 'is-active' : 'is-cancelled'}`}>{available ? 'Con cupo' : 'Sin cupo'}</span>
}

function Availability({ allowBooking, version, onSelect, products, loadingCatalog, types, role }) {
  const [draft, setDraft] = useState(() => ({ ...emptyPeriod, date: ecuadorDate(), type: '', search: '' }))
  const [query, setQuery] = useState(null)
  const [validation, setValidation] = useState(null)
  const [retry, setRetry] = useState(0)
  const request = useRequest(() => api.availability(query.params), [query, version, retry], Boolean(query))
  const matches = new Map((request.data || []).map(item => [item.equipo_id, item]))
  const searchTerm = draft.search.trim().toLocaleLowerCase()
  const items = products
    .filter(product => product.habilitado && product.roles_permitidos.includes(role) && product.unidades.some(unit => unit.habilitado))
    .filter(product => !draft.type || product.tipo === draft.type)
    .filter(product => query ? product.unidades.some(unit => matches.has(unit.id)) :
      [product.nombre, ...product.unidades.map(unit => unit.codigo_inventario)].some(name => name.toLocaleLowerCase().includes(searchTerm)))
    .map(product => ({ ...product, disponible: product.unidades.some(unit => matches.get(unit.id)?.disponible) }))
  function change(next) { setDraft(next); setQuery(null); setValidation(null) }
  function search(event) {
    event.preventDefault()
    try {
      const period = buildReservationPeriod(draft)
      setValidation(null)
      setQuery({ period, params: { ...period, p_tipo: draft.type || null, p_busqueda: draft.search.trim() || null } })
    } catch (failure) { setQuery(null); setValidation(failure) }
  }
  return <>
    <section className="panel reservas-search-panel" aria-labelledby="reservas-search-heading">
      <div className="reservas-section-heading">
        <h3 id="reservas-search-heading">Buscar disponibilidad</h3>
        <span className="reservas-time-zone"><Clock3 size={15} aria-hidden="true" /> Hora de Ecuador</span>
      </div>
      <form onSubmit={search}><PeriodInputs value={draft} onChange={period => change({ ...draft, ...period })} />
        <div className="reservas-search-controls">
        <div className="reservas-filter-row"><label>Tipo de producto<select value={draft.type} onChange={e => change({ ...draft, type: e.target.value })}><option value="">Todos los tipos</option>{types.map(({ codigo, nombre }) => <option key={codigo} value={codigo}>{nombre}</option>)}</select></label>
        <label>Buscar por nombre o código<input type="search" value={draft.search} onChange={e => change({ ...draft, search: e.target.value })} placeholder="Ej.: proyector" /></label></div>
        <button type="submit" className="reservas-search-button"><Search size={17} aria-hidden="true" /> Consultar disponibilidad</button>
        </div>
      </form>{validation && <ErrorNotice error={validation} />}
    </section>
    <section className="reservas-catalog" aria-busy={loadingCatalog || request.loading} aria-labelledby="reservas-catalog-heading">
      <div className="reservas-section-heading">
        <div>
          <h3 id="reservas-catalog-heading">Productos del laboratorio</h3>
          {!query && !loadingCatalog && <p className="muted">Consulta un período o abre el calendario de un producto.</p>}
        </div>
        {query && !request.loading && !request.error && <span className="reservas-count" role="status">{items.filter(item => item.disponible).length} disponibles de {items.length}</span>}
      </div>
      {loadingCatalog || request.loading ? <p className="reservas-empty" role="status">Comprobando disponibilidad…</p>
        : request.error ? <ErrorNotice error={request.error} onRetry={() => setRetry(value => value + 1)} />
        : !items.length ? <p className="reservas-empty">No se encontraron productos con esos filtros.</p>
        : <>{query && !items.some(item => item.disponible) && <p className="notice" role="status">No hay productos con cupo para este período. Prueba otro horario.</p>}
          <div className="reservas-equipment-grid">{items.map(product => {
            const rule = reservationRule(types, product.tipo, role)
            const stock = product.unidades.filter(unit => unit.habilitado).length
            const Icon = productIcons[product.tipo] || Package
            return <article className="reservas-equipment-card" key={product.id}>
              <div className="reservas-card-top">
                <span className="reservas-product-icon"><Icon size={23} aria-hidden="true" /></span>
                {query && <StatusBadge available={product.disponible} />}
              </div>
              <div className="reservas-product-heading">
                <p>{types.find(({ codigo }) => codigo === product.tipo)?.nombre || product.tipo}</p>
                <h4>{product.nombre}</h4>
              </div>
              <div className="reservas-product-details">
                <p><Package size={15} aria-hidden="true" /> <span>{stock} {stock === 1 ? 'unidad' : 'unidades'}</span></p>
                {rule && <p><Clock3 size={15} aria-hidden="true" /> <span>Hasta {rule.minutos_base} min{rule.minutos_extra > 0 && ` + ${rule.minutos_extra} min de extensión`}</span></p>}
              </div>
              <div className="reservas-equipment-actions">
                <button type="button" className="secondary" aria-label={`Calendario de ${product.nombre}`} onClick={() => onSelect({ mode: 'calendar', product, date: draft.date, rule })}><CalendarDays size={16} /> Calendario</button>
                {query && allowBooking && <button className="reservas-reserve-button" type="button" disabled={!product.disponible} onClick={() => onSelect({ mode: 'create', product, period: query.period, rule })}>Reservar producto</button>}
              </div>
            </article>
          })}</div>
        </>}
    </section>
  </>
}

function ReservationList({ history, equipment, version, onSelect, role, types }) {
  const [draft, setDraft] = useState(emptyFilters)
  const [filters, setFilters] = useState(emptyFilters)
  const [page, setPage] = useState(1)
  const [retry, setRetry] = useState(0)
  const [validation, setValidation] = useState(null)
  const users = useRequest(() => api.users(), [], history)
  const request = useRequest(() => api.list({
    p_historial: history, p_equipo_id: history ? filters.equipment || null : null,
    p_solicitante_id: history ? filters.requester || null : null,
    ...(!history && filters.type ? { p_tipo: filters.type } : {}),
    p_desde: filters.from || null, p_hasta: filters.until || null, p_estado: filters.status || null, p_pagina: page, p_tamano: 10,
  }), [history, filters, page, version, retry])
  const items = request.data || []
  const total = Number(items[0]?.total || 0)
  const pages = Math.max(1, Math.ceil(total / 10))
  function apply(event) {
    event.preventDefault()
    if (draft.from && draft.until && draft.from > draft.until) { setValidation(new Error('La fecha final del filtro no puede ser anterior a la inicial.')); return }
    setValidation(null); setFilters({ ...draft }); setPage(1)
  }
  return <section className="panel reservas-history-panel" aria-busy={request.loading}><div className="reservas-section-heading"><h3>{history ? 'Historial general de reservas' : 'Mis reservas'}</h3><button type="button" className="secondary small" disabled={request.loading} onClick={() => setRetry(value => value + 1)}><RefreshCw size={14} /> Actualizar</button></div>
    <form onSubmit={apply} className="reservas-list-filters"><div className="reservas-filter-grid">
      {history
        ? <label>Producto o código<select value={draft.equipment} onChange={e => setDraft({ ...draft, equipment: e.target.value })}><option value="">Todos los productos</option>{equipment.map(item => <option key={item.id} value={item.id}>{item.nombre} · {item.codigo_inventario}</option>)}</select></label>
        : <label>Tipo de producto<select value={draft.type} onChange={e => setDraft({ ...draft, type: e.target.value })}><option value="">Todos los tipos</option>{types.map(({ codigo, nombre }) => <option key={codigo} value={codigo}>{nombre}</option>)}</select></label>}
      {history && <label>Solicitante<select value={draft.requester} disabled={users.loading || Boolean(users.error)} onChange={e => setDraft({ ...draft, requester: e.target.value })}><option value="">Todos los solicitantes</option>{(users.data || []).map(user => <option key={user.usuario_id} value={user.usuario_id}>{user.nombre} · {ROLE_LABELS[user.rol]}</option>)}</select></label>}
      <label>Desde<input type="date" value={draft.from} onChange={e => setDraft({ ...draft, from: e.target.value })} /></label><label>Hasta<input type="date" value={draft.until} onChange={e => setDraft({ ...draft, until: e.target.value })} /></label>
      <label>Estado<select value={draft.status} onChange={e => setDraft({ ...draft, status: e.target.value })}><option value="">Todos los estados</option><option value="PENDIENTE">Pendiente</option><option value="ACTIVA">Entregada</option><option value="CANCELADA">Cancelada</option></select></label>
    </div><div className="reservas-inline-actions"><button type="submit" disabled={request.loading}>Aplicar filtros</button><button type="button" className="secondary" onClick={() => { setDraft(emptyFilters); setFilters({ ...emptyFilters }); setPage(1); setValidation(null) }}>Limpiar filtros</button></div></form>
    {validation && <ErrorNotice error={validation} />}{history && users.error && <ErrorNotice error={new Error('No se pudo cargar el selector de solicitantes. Puedes consultar el historial o reintentar al volver a abrir esta pestaña.')} />}
    {request.loading ? <p className="reservas-empty" role="status">Cargando reservas…</p> : request.error ? <ErrorNotice error={request.error} onRetry={() => setRetry(value => value + 1)} /> : <>
      <div className="table-wrap"><table className="reservas-table" role="table"><caption className="reservas-sr-only">{history ? 'Reservas de estudiantes y docentes' : 'Reservas de tu cuenta'} — horarios de Ecuador</caption><thead><tr><th>Reserva</th>{history && <th>Solicitante</th>}<th>Producto</th><th>Fecha y horario</th><th>Actividad</th><th>Estado</th>{(!history || canDelete(role)) && <th>Acciones</th>}</tr></thead>
      <tbody>{items.length ? items.map(row => {
        const rule = reservationRule(types, row.tipo, role)
        return <tr key={row.id}>
          <td data-label="Reserva"><code className="reservas-id">{row.id}</code></td>
          {history && <td data-label="Solicitante">{row.solicitante_nombre}<small>{ROLE_LABELS[row.solicitante_rol]}</small></td>}
          <td data-label="Producto" className="reservas-history-product"><strong>{row.equipo_nombre}</strong><small>{row.estado === 'PENDIENTE' ? 'Unidad por asignar' : row.codigo_inventario}</small></td>
          <td data-label="Fecha y horario" className="reservas-history-period">{formatPeriod(row.inicio, row.fin)}</td>
          <td data-label="Actividad" className="reservas-activity">{row.actividad}</td>
          <td data-label="Estado" className="reservas-history-status"><Status state={row.estado} released={row.liberado_en} /></td>
          {(!history || canDelete(role)) && <td data-label="Acciones" className="reservas-history-actions"><div className="reservas-row-actions">
            {!history && row.estado === 'PENDIENTE' &&
              <button type="button" className="secondary small" onClick={() => onSelect({ mode: 'modify', row, rule })}><Pencil size={13} /> Modificar</button>}
            {!history && row.estado === 'ACTIVA' && !row.liberado_en && Date.parse(row.fin) > Date.now() && rule?.minutos_extra > 0 &&
              <button type="button" className="secondary small" onClick={() => onSelect({ mode: 'extend', row, rule })}><Clock3 size={13} /> Extender</button>}
            {!history && row.estado !== 'CANCELADA' && <button type="button" className="secondary small" onClick={() => onSelect({ mode: 'qr', row })}>Ver QR</button>}
            {!history && row.estado === 'PENDIENTE' && <button type="button" className="secondary small" onClick={() => onSelect({ mode: 'cancel', row })}><Ban size={13} /> Cancelar</button>}
            {canDelete(role) && row.estado !== 'ACTIVA' && <button type="button" className="secondary small" onClick={() => onSelect({ mode: 'delete', row })}><Trash2 size={13} /> Eliminar</button>}
            {((!canDelete(role) && row.estado === 'CANCELADA') || (history && row.estado === 'ACTIVA')) &&
              <span className="muted">Sin acciones</span>}
          </div></td>}
        </tr>
      }) : <tr><td colSpan={history ? 8 : 7} className="empty">{page > 1 ? 'Esta página ya no tiene resultados. Vuelve a la página anterior.' : history ? 'No hay reservas que coincidan con los filtros.' : 'No tienes reservas que coincidan con los filtros.'}</td></tr>}</tbody></table></div>
      <div className="reservas-pagination"><span>{items.length ? `${total} reservas · página ${page} de ${pages}` : `Página ${page}`} · hora de Ecuador</span><div><button type="button" className="secondary small" disabled={page === 1} onClick={() => setPage(value => value - 1)}>Anterior</button><button type="button" className="secondary small" disabled={!items.length || page >= pages} onClick={() => setPage(value => value + 1)}>Siguiente</button></div></div>
    </>}
  </section>
}

export default function Reservas({ session }) {
  const [tab, setTab] = useState('availability')
  const [retry, setRetry] = useState(0)
  const [version, setVersion] = useState(0)
  const [selection, setSelection] = useState(null)
  const showAction = selection && !['calendar', 'qr', 'pending'].includes(selection.mode)
  const [success, setSuccess] = useState(null)
  const profile = useRequest(() => api.profile(session.user.id), [session?.user?.id, retry], Boolean(isConfigured && session))
  const authorized = Boolean(profile.data?.autorizado && isKnownRole(profile.data?.rol))
  const catalog = useRequest(() => api.products(), [session?.user?.id, retry], authorized)
  const role = profile.data?.rol
  const typeRequest = useRequest(() => api.types(), [session?.user?.id, retry], authorized)
  const types = equipmentTypes(typeRequest.data)
  function onSaved(row, mode) {
    setSuccess(mode === 'create' ? null : { row, mode })
    setSelection(mode === 'create' ? { mode: 'pending', row, product: selection.product } : null)
    setVersion(value => value + 1)
  }
  const products = catalog.data || []
  const equipment = products.filter(product => canViewHistory(role) || product.roles_permitidos.includes(role))
    .flatMap(product => product.unidades.map(unit => ({ ...unit, nombre: product.nombre })))
  return <div className="module-page reservas-module reservas-booking">
    <header className="reservas-hero">
      <div className="reservas-hero-content">
        <h2>Reserva de equipos</h2>
        <p>Encuentra el equipo que necesitas y aparta un horario para tu actividad.</p>
      </div>
    </header>
    {!isConfigured ? <div className="notice" role="status">La conexión con el servicio aún no está configurada. Contacta al responsable del laboratorio.</div>
      : !session ? <div className="notice" role="status">Inicia sesión con tu cuenta para consultar disponibilidad y gestionar tus reservas. El formulario de acceso está debajo.</div>
      : profile.loading ? <p className="panel" role="status">Verificando tu autorización…</p>
      : profile.error ? <ErrorNotice error={profile.error} onRetry={() => setRetry(value => value + 1)} />
      : !authorized ? <div className="panel"><h3>Cuenta pendiente de autorización</h3><p>Tu sesión está iniciada, pero necesitas autorización de LABFIS para utilizar este módulo. Solicítala al personal del laboratorio.</p><button type="button" className="secondary" onClick={() => setRetry(value => value + 1)}><RefreshCw size={15} /> Comprobar autorización</button></div>
      : <><div className="reservas-workspace-bar">
        <div className="tabs reservas-tabs" role="tablist" aria-label="Secciones de reservas">
          <button id="reservas-tab-availability" type="button" role="tab" aria-controls="reservas-tab-panel" aria-selected={tab === 'availability'} className={tab === 'availability' ? 'active' : ''} onClick={() => { setSelection(null); setTab('availability') }}>
            <CalendarDays size={17} aria-hidden="true" /> Disponibilidad
          </button>
          {canReserve(role) && <button id="reservas-tab-own" type="button" role="tab" aria-controls="reservas-tab-panel" aria-selected={tab === 'own'} className={tab === 'own' ? 'active' : ''} onClick={() => { setSelection(null); setTab('own') }}>
            <ClipboardList size={17} aria-hidden="true" /> Mis reservas
          </button>}
          {canViewHistory(role) && <button id="reservas-tab-history" type="button" role="tab" aria-controls="reservas-tab-panel" aria-selected={tab === 'history'} className={tab === 'history' ? 'active' : ''} onClick={() => { setSelection(null); setTab('history') }}>
            <History size={17} aria-hidden="true" /> Historial general
          </button>}
        </div>
        <div className="reservas-user">
          <span className="reservas-user-icon"><UserRound size={17} aria-hidden="true" /></span>
          <span><strong>{profile.data.nombre}</strong><small>{ROLE_LABELS[role]}</small></span>
        </div>
        </div>
        {success && <div className="message success" role="status"><div className="reservas-section-heading"><strong>{success.mode === 'modify' ? 'Reserva modificada' : success.mode === 'delete' ? 'Reserva eliminada' : success.mode === 'extend' ? 'Reserva extendida' : 'Reserva cancelada'}</strong><button type="button" className="secondary small" aria-label="Cerrar confirmación" onClick={() => setSuccess(null)}><X size={14} /></button></div><p><code className="reservas-id">{success.row.id}</code></p><p>{success.row.equipo_nombre || products.find(item => item.id === success.row.producto_id)?.nombre || 'Producto reservado'} · {formatPeriod(success.row.inicio, success.row.fin)}</p>{success.mode !== 'delete' && <Status state={success.row.estado} />}</div>}
        {catalog.error && <ErrorNotice error={catalog.error} onRetry={() => setRetry(value => value + 1)} />}
        <div id="reservas-tab-panel" role="tabpanel" aria-labelledby={`reservas-tab-${tab}`}>
          <div hidden={showAction}>
            {tab === 'availability' ? <Availability products={products} loadingCatalog={catalog.loading} types={types} role={role} allowBooking={canReserve(role)} version={version} onSelect={setSelection} /> : catalog.loading ? <p className="panel" role="status">Cargando catálogo…</p> : <ReservationList key={tab} role={role} types={types} history={tab === 'history'} equipment={equipment} version={version} onSelect={setSelection} />}
          </div>
          {showAction && <ReservationAction selection={selection} onClose={() => setSelection(null)}
            onSaved={onSaved} onConflict={() => setVersion(value => value + 1)} />}
        </div>
        {selection?.mode === 'calendar'
          ? <ProductCalendar selection={selection} version={version} role={role} onClose={() => setSelection(null)} onSelect={setSelection} />
          : selection?.mode === 'qr' ? <ReservationQrDialog row={selection.row} userId={session.user.id} onClose={() => setSelection(null)} />
            : selection?.mode === 'pending' && <PendingDialog row={selection.row} product={selection.product} userId={session.user.id} onClose={() => setSelection(null)} onView={() => { setSelection(null); setTab('own') }} />}
      </>}
  </div>
}
