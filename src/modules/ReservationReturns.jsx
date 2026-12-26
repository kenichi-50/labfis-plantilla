import { useRef, useState } from 'react'
import { CalendarClock, UserRound } from 'lucide-react'
import ReservationActionPanel, { ReservationSummary } from '../components/ReservationActionPanel'
import ReservationLookup from '../components/ReservationLookup'
import { useRequest } from '../lib/useRequest'
import { ecuadorDate } from '../lib/reservationDates'
import { MOVEMENTS_PAGE_SIZE, periodFields, reservationError } from '../lib/reservasApi'

import { GestionPager } from './GestionQuery'

function dateTime(timestamp) {
  const { date, time } = periodFields(timestamp)
  return `${date} · ${time}`
}

function ReturnAction({ action, row, validation, api, onClose, onSaved }) {
  const [condition, setCondition] = useState('')
  const [note, setNote] = useState('')
  const [until, setUntil] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const pending = useRef(false)
  const isReturn = action === 'return'
  const isRestriction = action === 'restrict'
  const canSubmit = isReturn ? row.codigo_inventario && condition && (condition !== 'MAL_ESTADO' || note.trim()) :
    !isRestriction || until >= ecuadorDate()
  const title = isReturn ? 'Registrar devolución' : isRestriction ? 'Restringir reservas' : 'Levantar restricción'

  async function submit(event) {
    event.preventDefault()
    if (pending.current || !canSubmit) return
    pending.current = true
    setBusy(true)
    setError(null)
    try {
      if (isReturn && validation) await api.returnByReservation(row.reserva_id, validation, condition, note.trim())
      else if (isReturn) await api.returnEquipment({
        reservationId: row.reserva_id, code: row.codigo_inventario, condition, note: note.trim(),
      })
      else if (isRestriction) await api.restrict(row.devolucion_id, until)
      else await api.liftRestriction(row.restriccion_id)
      onSaved(action)
    } catch (failure) { setError(failure) }
    finally { pending.current = false; setBusy(false) }
  }

  const confirmLabel = isReturn ? 'Confirmar devolución' : isRestriction ? 'Aplicar restricción' : 'Confirmar levantamiento'
  return <ReservationActionPanel title={title} onSubmit={submit} onBack={onClose} busy={busy}
    confirmLabel={busy ? 'Procesando…' : confirmLabel} confirmDisabled={!canSubmit}
    fieldsTitle={isReturn ? 'Condición del equipo' : isRestriction ? 'Plazo de la restricción' : 'Confirmación'}
    summary={<ReservationSummary title={row.equipo} details={[
      { label: 'Solicitante', value: row.solicitante, icon: UserRound },
      row.fin_previsto && { label: 'Fin previsto · hora de Ecuador', value: dateTime(row.fin_previsto), icon: CalendarClock },
      row.reserva_id && { label: 'ID de reserva', value: <code>{row.reserva_id}</code> },
      !isReturn && row.codigo_inventario && { label: 'Código de inventario', value: <code>{row.codigo_inventario}</code> },
    ]} />}>
    {isReturn ? <>
      <label>Código de la etiqueta<input readOnly value={row.codigo_inventario || ''} /></label>
      {!row.codigo_inventario && <p className="message error" role="alert">No hay un código de etiqueta registrado en la entrega.</p>}
      <label>Estado del equipo<select value={condition} required disabled={busy} onChange={event => setCondition(event.target.value)}>
        <option value="">Selecciona el estado</option><option value="BUENO">Buen estado</option><option value="MAL_ESTADO">Mal estado</option>
      </select></label>
      <label>{condition === 'MAL_ESTADO' ? 'Describe los daños' : 'Observaciones'}<textarea value={note} rows={3} maxLength={1000}
        required={condition === 'MAL_ESTADO'} disabled={busy} onChange={event => setNote(event.target.value)} /></label>
    </> : isRestriction ? <>
      <p>{row.tardia && row.condicion === 'MAL_ESTADO' ? 'Devolución tardía y en mal estado.' : row.tardia ? 'Devolución tardía.' : 'Devolución en mal estado.'}</p>
      <label>Último día de restricción<input type="date" required min={ecuadorDate()} value={until} disabled={busy}
        onChange={event => setUntil(event.target.value)} /></label>
      <p className="hint">Hasta ese día inclusive, la cuenta no podrá crear, mover ni extender reservas.</p>
    </> : <p>Confirma que quieres levantar esta restricción de reservas.</p>}
    {error && <p className="message error" role="alert">{reservationError(error)}</p>}
  </ReservationActionPanel>
}

export default function ReservationReturns({ api }) {
  const [registered, setRegistered] = useState(false)
  const [term, setTerm] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [order, setOrder] = useState(null)
  const [revision, setRevision] = useState(0)
  const [target, setTarget] = useState(null)
  const [notice, setNotice] = useState('')
  const ascending = order ?? !registered
  const request = useRequest(() => api.returns({ registered, search, page, ascending }), [registered, search, page, ascending, revision])
  const rows = request.data || []
  function chooseList(value) { setRegistered(value); setPage(1); setTarget(null); setNotice('') }
  function chooseAction(row, action, validation) { setTarget({ row, action, validation }); setNotice('') }
  function saved(action) {
    if (action === 'return') { setRegistered(true); setPage(1) }
    setTarget(null)
    setNotice({ return: 'Devolución registrada.', restrict: 'Restricción aplicada.', lift: 'Restricción levantada.' }[action])
    setRevision(value => value + 1)
  }

  return <>
    <div hidden={Boolean(target)}>
      {!registered && <ReservationLookup api={api} isReturn version={revision}
        onSelect={(row, validation) => chooseAction({ ...row, fin_previsto: row.fin }, 'return', validation)} />}
      <section className="panel" aria-busy={request.loading}>
        <div className="reservas-section-heading"><h3>Devolución de equipos</h3>
          <button type="button" className="secondary small" disabled={request.loading} onClick={() => setRevision(value => value + 1)}>Actualizar</button></div>
        <div className="tabs" aria-label="Estado de devoluciones">
          <button type="button" className={!registered ? 'active' : ''} aria-pressed={!registered} onClick={() => chooseList(false)}>Pendientes</button>
          <button type="button" className={registered ? 'active' : ''} aria-pressed={registered} onClick={() => chooseList(true)}>Registradas</button>
        </div>
        <form onSubmit={event => { event.preventDefault(); setSearch(term.trim()); setPage(1); setTarget(null) }}>
          <div className="gestion-filter-grid">
            <label>Buscar devolución<input type="search" value={term} maxLength={200} onChange={event => setTerm(event.target.value)} placeholder="Nombre del solicitante, equipo o código" /></label>
            <label>Orden por fecha<select value={ascending ? 'asc' : 'desc'} onChange={event => { setOrder(event.target.value === 'asc'); setPage(1); setTarget(null) }}>
              <option value="asc">Más antiguas primero</option><option value="desc">Más recientes primero</option>
            </select></label>
          </div>
          <button type="submit" className="secondary small">Buscar</button>
        </form>
        {notice && <p className="message success" role="status">{notice}</p>}
        {request.loading ? <p role="status">Cargando devoluciones…</p> : request.error ? <p className="message error" role="alert">{reservationError(request.error)}</p> : <>
          <div className="table-wrap"><table><thead><tr><th>Solicitante</th><th>Equipo</th><th>Fin previsto</th>{registered && <th>Devolución</th>}<th>Acciones</th></tr></thead><tbody>
            {rows.map(row => <tr key={row.devolucion_id || row.reserva_id}>
              <td>{row.solicitante}</td><td>{row.equipo} · {row.codigo_inventario}</td>
              <td>{dateTime(row.fin_previsto)}{!registered && row.tardia && <small className="gestion-secondary">Devolución pendiente con retraso</small>}</td>
              {registered && <td>{dateTime(row.devuelto_en)}<br />{row.condicion === 'BUENO' ? 'Buen estado' : 'Mal estado'}
                {row.tardia && ' · Tardía'}{row.observaciones && <p>{row.observaciones}</p>}</td>}
              <td>{!registered ? <button type="button" className="secondary small" onClick={() => chooseAction(row, 'return')}>Registrar devolución</button> :
                row.restriccion_vigente ? <>
                  <p>Restringido hasta {row.restringido_hasta}</p>
                  <button type="button" className="secondary small" onClick={() => chooseAction(row, 'lift')}>Levantar restricción</button>
                </> : row.restriccion_id ? 'Restricción finalizada' :
                  (row.tardia || row.condicion === 'MAL_ESTADO') ?
                    <button type="button" className="secondary small" onClick={() => chooseAction(row, 'restrict')}>Restringir reservas</button> : 'Sin incidencias'}</td>
            </tr>)}
            {!rows.length && <tr><td colSpan={registered ? 5 : 4}>No hay devoluciones con estos filtros.</td></tr>}
          </tbody></table></div>
          {(page > 1 || rows[0]?.total > MOVEMENTS_PAGE_SIZE) && <GestionPager page={page} total={rows[0]?.total == null ? null : Number(rows[0].total)}
            pageSize={MOVEMENTS_PAGE_SIZE} label="devoluciones" onPage={value => { setPage(value); setTarget(null) }} />}
        </>}
      </section>
    </div>
    {target && <ReturnAction key={target.action + (target.row.devolucion_id || target.row.reserva_id) + (target.validation || '')} action={target.action} row={target.row} validation={target.validation} api={api}
      onSaved={saved} onClose={() => setTarget(null)} />}
  </>
}
